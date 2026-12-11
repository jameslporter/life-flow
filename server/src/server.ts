import { mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';

import { createAuth, migrate } from './auth.ts';
import type { Config } from './config.ts';
import { createMailer, type Mailer } from './mail.ts';
import { createSync } from './sync.ts';
import { appleAppSiteAssociation, assetLinks } from './well-known.ts';

function openDatabase(path: string) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return db;
}

/**
 * One small HTTP server for Life flow, meant to sit behind Caddy on 127.0.0.1:
 * - /api/auth/*   Better Auth: magic-link sign-in, sessions, sign-out, account deletion
 * - /api/sign-in-error   where a failed sign-in link reports why, as JSON
 * - /sync/<user>/<list>   TinyBase sync over WebSocket, for signed-in users only
 * - /.well-known/apple-app-site-association and /.well-known/assetlinks.json
 * - /healthz
 */
export async function startServer(config: Config, options: { mailer?: Mailer; log?: (line: string) => void } = {}) {
  const log = options.log ?? console.log;
  mkdirSync(config.dataDir, { recursive: true });
  const authDb = openDatabase(join(config.dataDir, 'auth.db'));
  const syncDb = openDatabase(join(config.dataDir, 'sync.db'));
  const mailer = options.mailer ?? createMailer(config.mail, log);

  let deleteUserData: (userId: string) => Promise<void> = async () => {};
  const auth = createAuth({ config, db: authDb, mailer, onUserDeleted: (id) => deleteUserData(id) });
  await migrate(auth);

  const sync = createSync({
    db: syncDb,
    log,
    userIdFor: async (request) => {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
      return session?.user.id ?? null;
    },
  });
  deleteUserData = sync.deleteUserData;

  const authHandler = toNodeHandler(auth);
  const json = (body: unknown) => JSON.stringify(body, null, 2);

  const http: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/api/auth/')) return void authHandler(req, res);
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
  log(`[server] Life flow server listening on http://${config.host}:${port} for ${config.publicUrl}`);

  async function close() {
    for (const client of sync.wss.clients) client.terminate();
    await sync.server.destroy();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    authDb.close();
    syncDb.close();
  }

  return { http, port, auth, sync, close };
}
