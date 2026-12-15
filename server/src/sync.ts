import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';

import { createMergeableStore } from 'tinybase/mergeable-store';
import { createSqliteNodePersister } from 'tinybase/persisters/persister-sqlite-node';
import { createWsServer } from 'tinybase/synchronizers/synchronizer-ws-server';
import { WebSocket, WebSocketServer } from 'ws';

/**
 * Each of a person's lists is one TinyBase path, `sync/<user id>/<list id>`, saved in
 * sync.db as its own table. A client may only open paths under its own user id; the
 * session cookie it connects with says who it is.
 */
const PATH = /^sync\/([A-Za-z0-9]{1,64})\/([a-z0-9]{1,64})$/;

/**
 * A list two people share (sharing.ts) is `sync/shared/<list id>`, saved as the table
 * `shared_<list id>`. Only its two members may open it. Checked before PATH, which it would
 * otherwise match.
 */
const SHARED_PATH = /^sync\/shared\/([a-f0-9]{32})$/;

/** Sent to open connections when their account is deleted. */
export const CLOSE_ACCOUNT_DELETED = 4001;
/** Sent to open connections to a shared list when the sharing ends. */
export const CLOSE_SHARE_ENDED = 4002;

export const tableFor = (userId: string, listId: string) => `list_${userId}_${listId}`;
export const sharedTableFor = (listId: string) => `shared_${listId}`;

type Options = {
  db: DatabaseSync;
  /** The signed-in user's id for a WebSocket upgrade request, or null. */
  userIdFor: (request: IncomingMessage) => Promise<string | null>;
  /** Whether a user is one of the two people sharing a list. */
  sharesList: (userId: string, listId: string) => boolean;
  log?: (line: string) => void;
};

const pathOf = (request: IncomingMessage) => (request.url ?? '').replace(/^\/|\?.*$/g, '');

export function createSync({ db, userIdFor, sharesList, log = console.log }: Options) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const socketsByUser = new Map<string, Set<WebSocket>>();
  const socketsByShare = new Map<string, Set<WebSocket>>();

  const track = (map: Map<string, Set<WebSocket>>, key: string, socket: WebSocket) => {
    const sockets = map.get(key) ?? new Set();
    sockets.add(socket);
    map.set(key, sockets);
    socket.on('close', () => {
      sockets.delete(socket);
      if (sockets.size === 0) map.delete(key);
    });
  };

  wss.on('connection', (socket, request) => {
    const path = pathOf(request);
    const listId = SHARED_PATH.exec(path)?.[1];
    if (listId) return track(socketsByShare, listId, socket);
    const userId = PATH.exec(path)?.[1];
    if (userId) track(socketsByUser, userId, socket);
  });

  const server = createWsServer(wss, {
    createPersisterForPath: (pathId) => {
      const shared = SHARED_PATH.exec(pathId);
      if (shared) return createSqliteNodePersister(createMergeableStore(), db, sharedTableFor(shared[1]));
      const match = PATH.exec(pathId);
      if (!match) return undefined;
      return createSqliteNodePersister(createMergeableStore(), db, tableFor(match[1], match[2]));
    },
    authorize: async (pathId, request) => {
      const shared = SHARED_PATH.exec(pathId);
      const match = shared ? null : PATH.exec(pathId);
      if (!shared && !match) return undefined;
      const userId = await userIdFor(request).catch(() => null);
      if (!userId) return undefined;
      if (shared ? !sharesList(userId, shared[1]) : userId !== match![1]) return undefined;
      return { context: { userId } };
    },
    onIgnoredError: (e) => log(`[sync] ${e instanceof Error ? e.message : String(e)}`),
  });

  /** Waits for the server to let go of a path, so nothing saves it again after it's deleted. */
  async function released(matches: (pathId: string) => boolean) {
    for (let i = 0; i < 50 && server.getPathIds().some(matches); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** After two people stop sharing: disconnects them from their shared list and deletes it. */
  async function deleteSharedList(listId: string) {
    for (const socket of socketsByShare.get(listId) ?? []) socket.close(CLOSE_SHARE_ENDED, 'Sharing ended');
    await released((p) => p === `sync/shared/${listId}`);
    db.exec(`DROP TABLE IF EXISTS "${sharedTableFor(listId)}"`);
    log('[sync] Deleted a shared list');
  }

  /** Disconnects an account's devices and deletes its saved lists. */
  async function deleteUserData(userId: string) {
    for (const socket of socketsByUser.get(userId) ?? []) socket.close(CLOSE_ACCOUNT_DELETED, 'Account deleted');
    // Wait for the server to let go of the account's paths, so nothing saves them again.
    const prefix = `sync/${userId}/`;
    await released((p) => p.startsWith(prefix));
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ? ESCAPE '\\'`)
      .all(`list\\_${userId}\\_%`) as { name: string }[];
    for (const { name } of tables) db.exec(`DROP TABLE IF EXISTS "${name.replace(/"/g, '""')}"`);
    log(`[sync] Deleted ${tables.length} list(s) for a deleted account`);
  }

  return { wss, server, deleteUserData, deleteSharedList };
}
