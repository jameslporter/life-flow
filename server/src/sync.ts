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

/** Sent to open connections when their account is deleted. */
export const CLOSE_ACCOUNT_DELETED = 4001;

export const tableFor = (userId: string, listId: string) => `list_${userId}_${listId}`;

type Options = {
  db: DatabaseSync;
  /** The signed-in user's id for a WebSocket upgrade request, or null. */
  userIdFor: (request: IncomingMessage) => Promise<string | null>;
  log?: (line: string) => void;
};

export function createSync({ db, userIdFor, log = console.log }: Options) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const socketsByUser = new Map<string, Set<WebSocket>>();

  wss.on('connection', (socket, request) => {
    const userId = PATH.exec((request.url ?? '').replace(/^\/|\?.*$/g, ''))?.[1];
    if (!userId) return;
    const sockets = socketsByUser.get(userId) ?? new Set();
    sockets.add(socket);
    socketsByUser.set(userId, sockets);
    socket.on('close', () => {
      sockets.delete(socket);
      if (sockets.size === 0) socketsByUser.delete(userId);
    });
  });

  const server = createWsServer(wss, {
    createPersisterForPath: (pathId) => {
      const match = PATH.exec(pathId);
      if (!match) return undefined;
      return createSqliteNodePersister(createMergeableStore(), db, tableFor(match[1], match[2]));
    },
    authorize: async (pathId, request) => {
      const match = PATH.exec(pathId);
      if (!match) return undefined;
      const userId = await userIdFor(request).catch(() => null);
      if (userId !== match[1]) return undefined;
      return { context: { userId } };
    },
    onIgnoredError: (e) => log(`[sync] ${e instanceof Error ? e.message : String(e)}`),
  });

  /** Disconnects an account's devices and deletes its saved lists. */
  async function deleteUserData(userId: string) {
    for (const socket of socketsByUser.get(userId) ?? []) socket.close(CLOSE_ACCOUNT_DELETED, 'Account deleted');
    // Wait for the server to let go of the account's paths, so nothing saves them again.
    const prefix = `sync/${userId}/`;
    for (let i = 0; i < 50 && server.getPathIds().some((p) => p.startsWith(prefix)); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ? ESCAPE '\\'`)
      .all(`list\\_${userId}\\_%`) as { name: string }[];
    for (const { name } of tables) db.exec(`DROP TABLE IF EXISTS "${name.replace(/"/g, '""')}"`);
    log(`[sync] Deleted ${tables.length} list(s) for a deleted account`);
  }

  return { wss, server, deleteUserData };
}
