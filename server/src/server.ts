import { mkdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';

import { createAuth, migrate } from './auth.ts';
import type { Config } from './config.ts';
import { createMailer, type Mailer } from './mail.ts';
import { createNotifications } from './notifications.ts';
import { createPush, expoTransport, isPushToken, type PushTransport } from './push.ts';
import { createSharing, SharingError } from './sharing.ts';
import { createSync } from './sync.ts';
import { appleAppSiteAssociation, assetLinks } from './well-known.ts';

/** Reads a small request body; anything over 4 KB is cut off and fails to parse. */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > 4096) {
        req.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const json = (body: unknown) => JSON.stringify(body, null, 2);

function openDatabase(path: string) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return db;
}

/**
 * One small HTTP server for MindAll, meant to sit behind Caddy on 127.0.0.1:
 * - /api/auth/*   Better Auth: magic-link sign-in, sessions, sign-out, account deletion
 * - /api/sign-in-error   where a failed sign-in link reports why, as JSON
 * - /api/sharing   sharing tasks with one other person: invites, accepting, stopping (sharing.ts)
 * - /api/push   a phone's push token, so it gets notifications (push.ts, notifications.ts)
 * - /sync/<user>/<list>   TinyBase sync over WebSocket, for signed-in users only
 * - /sync/shared/<list>   the list two people share, for those two only
 * - /.well-known/apple-app-site-association and /.well-known/assetlinks.json
 * - /healthz
 */
export async function startServer(
  config: Config,
  options: { mailer?: Mailer; pushTransport?: PushTransport; notifyDelayMs?: number; log?: (line: string) => void } = {}
) {
  const log = options.log ?? console.log;
  mkdirSync(config.dataDir, { recursive: true });
  const authDb = openDatabase(join(config.dataDir, 'auth.db'));
  const syncDb = openDatabase(join(config.dataDir, 'sync.db'));
  const mailer = options.mailer ?? createMailer(config.mail, log);

  let onUserDeleted: (userId: string) => Promise<void> = async () => {};
  const auth = createAuth({ config, db: authDb, mailer, onUserDeleted: (id) => onUserDeleted(id) });
  await migrate(auth);
  const sharing = createSharing(authDb);
  const push = createPush(authDb, { transport: options.pushTransport ?? expoTransport(config.expoAccessToken), log });
  const notifications = createNotifications({
    notify: push.notify,
    person: sharing.person,
    partnerOn: sharing.partnerOn,
    gatherMs: options.notifyDelayMs,
  });

  const userIdFor = async (request: IncomingMessage) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    return session?.user.id ?? null;
  };

  const sync = createSync({
    db: syncDb,
    log,
    userIdFor,
    sharesList: sharing.isMember,
    onSharedTaskWrite: notifications.sharedTaskWrite,
  });
  onUserDeleted = async (userId) => {
    push.removeUser(userId);
    const sharedList = sharing.removeUser(userId);
    if (sharedList) await sync.deleteSharedList(sharedList);
    await sync.deleteUserData(userId);
  };

  const trustedOrigins = new Set([config.publicUrl, ...config.trustedOrigins]);

  const text = (v: unknown) => (typeof v === 'string' ? v : '');

  /**
   * The app's own API calls: checks the session and, for a change, that it comes from the
   * app. Answers the request itself and returns null when it shouldn't go on.
   */
  async function appRequest(req: IncomingMessage, res: ServerResponse) {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(json(body));
    };
    const userId = await userIdFor(req).catch(() => null);
    if (!userId) return void reply(401, { code: 'UNAUTHORIZED' });
    if (req.method === 'GET') return { userId, reply, body: {} as Record<string, unknown> };
    if (req.method !== 'POST') return void reply(404, { code: 'NOT_FOUND' });
    // Browsers send the session cookie with any request, so changes must come from the app
    // itself: a JSON body (which another site can't send without asking first) from no other origin.
    const origin = req.headers.origin;
    if ((origin && !trustedOrigins.has(origin)) || !req.headers['content-type']?.startsWith('application/json')) {
      return void reply(403, { code: 'FORBIDDEN' });
    }
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      if (!body || typeof body !== 'object') throw new Error('Not an object');
      return { userId, reply, body: body as Record<string, unknown> };
    } catch {
      return void reply(400, { code: 'BAD_REQUEST' });
    }
  }

  /** /api/push/register and /api/push/unregister: a phone's Expo push token. */
  async function handlePush(req: IncomingMessage, res: ServerResponse, path: string) {
    const request = await appRequest(req, res);
    if (!request) return;
    const { userId, reply, body } = request;
    const token = text(body.token);
    if (req.method !== 'POST' || !isPushToken(token)) return reply(req.method === 'POST' ? 400 : 404, { code: 'BAD_REQUEST' });
    if (path === '/api/push/register') push.register(userId, token, text(body.platform));
    else if (path === '/api/push/unregister') push.unregister(userId, token);
    else return reply(404, { code: 'NOT_FOUND' });
    reply(200, { ok: true });
  }

  /** /api/sharing: what the signed-in person's sharing looks like, and changes to it. */
  async function handleSharing(req: IncomingMessage, res: ServerResponse, path: string) {
    const request = await appRequest(req, res);
    if (!request) return;
    const { userId, reply, body } = request;
    if (req.method === 'GET') {
      return path === '/api/sharing' ? reply(200, sharing.status(userId)) : reply(404, { code: 'NOT_FOUND' });
    }
    try {
      switch (path) {
        case '/api/sharing/invite': {
          const email = text(body.email);
          sharing.invite(userId, email);
          notifications.shareInvite(userId, sharing.userIdForEmail(email));
          break;
        }
        case '/api/sharing/cancel':
          sharing.cancel(userId);
          break;
        case '/api/sharing/decline':
          sharing.decline(userId, text(body.id));
          break;
        case '/api/sharing/accept':
          sharing.accept(userId, text(body.id));
          break;
        case '/api/sharing/stop': {
          const listId = sharing.stop(userId);
          if (listId) await sync.deleteSharedList(listId);
          break;
        }
        default:
          return reply(404, { code: 'NOT_FOUND' });
      }
    } catch (e) {
      if (e instanceof SharingError) return reply(400, { code: e.code });
      throw e;
    }
    reply(200, sharing.status(userId));
  }

  const authHandler = toNodeHandler(auth);

  const http: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/api/auth/')) return void authHandler(req, res);
    if (path === '/api/sharing' || path.startsWith('/api/sharing/')) {
      return void handleSharing(req, res, path).catch((e) => {
        log(`[sharing] ${e instanceof Error ? e.message : String(e)}`);
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
        res.end(json({ code: 'SERVER_ERROR' }));
      });
    }
    if (path.startsWith('/api/push/')) {
      return void handlePush(req, res, path).catch((e) => {
        log(`[push] ${e instanceof Error ? e.message : String(e)}`);
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
        res.end(json({ code: 'SERVER_ERROR' }));
      });
    }
    if (path === '/api/sign-in-error') {
      // Where a failed sign-in link lands (the app passes it as errorCallbackURL), so the
      // app gets the reason as JSON instead of following a redirect to a web page.
      const params = new URL(req.url ?? '/', 'http://x').searchParams;
      res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return void res.end(json({ code: params.get('error') ?? 'UNKNOWN', message: params.get('error_description') ?? '' }));
    }
    if (req.method === 'GET' && path === '/.well-known/apple-app-site-association') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=3600' });
      return void res.end(json(appleAppSiteAssociation(config)));
    }
    if (req.method === 'GET' && path === '/.well-known/assetlinks.json') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=3600' });
      return void res.end(json(assetLinks(config)));
    }
    if (path === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return void res.end('ok');
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });

  http.on('upgrade', (req, socket, head) => {
    if (!(req.url ?? '').startsWith('/sync/')) return void socket.destroy();
    sync.wss.handleUpgrade(req, socket, head, (ws) => sync.wss.emit('connection', ws, req));
  });

  await new Promise<void>((resolve) => http.listen(config.port, config.host, resolve));
  const address = http.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  log(`[server] MindAll server listening on http://${config.host}:${port} for ${config.publicUrl}`);

  async function close() {
    notifications.close();
    push.close();
    for (const client of sync.wss.clients) client.terminate();
    await sync.server.destroy();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    authDb.close();
    syncDb.close();
  }

  return { http, port, auth, sync, sharing, push, close };
}
