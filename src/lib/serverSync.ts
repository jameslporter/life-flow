import { AppState } from 'react-native';
import type { MergeableStore } from 'tinybase/mergeable-store';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';

import { getSessionCookie } from './authClient';
import { getServerUrl } from './serverUrl';

export type SyncStatus =
  /** Not signed in, or this build has no server. */
  | 'off'
  | 'connecting'
  /** Connected: edits here and on other devices are exchanged as they happen. */
  | 'synced'
  /** Can't reach the server; edits are saved on the device and sent on reconnecting. */
  | 'offline'
  /** The server no longer accepts this device's session. */
  | 'signed-out'
  /** The account was deleted, on this device or another. */
  | 'deleted';

/** The server closes connections with these codes (server/src/sync.ts). */
const CLOSE_UNAUTHORIZED = 1008;
const CLOSE_ACCOUNT_DELETED = 4001;
const CLOSE_SHARE_ENDED = 4002;

type Options = {
  store: MergeableStore;
  /** The list's path under /sync/: `<user id>/personal`, or `shared/<id>` for a shared list. */
  path: string;
  onStatus: (status: SyncStatus) => void;
  /** A shared list: the two people stopped sharing it. Syncing stops. */
  onShareEnded?: () => void;
  /** After the first full exchange with the server. */
  onFirstSync?: () => void;
  /** The server refused the session. Resolves true if the session is still good after all. */
  checkSession: () => Promise<boolean>;
};

async function openSocket(url: string): Promise<WebSocket> {
  const cookie = await getSessionCookie();
  // React Native's WebSocket takes headers as a third argument; browsers send cookies themselves.
  const Socket = WebSocket as unknown as new (url: string, protocols?: string[], options?: object) => WebSocket;
  const ws = cookie ? new Socket(url, [], { headers: { Cookie: cookie } }) : new WebSocket(url);
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('Could not connect to the sync server'));
    ws.onclose = () => reject(new Error('The sync server closed the connection'));
  });
}

/**
 * Keeps a list in step with the server while the app is open: connects, exchanges every
 * change both ways, and reconnects after network drops (sooner when the app comes back to
 * the foreground). Returns a function that stops it.
 */
export function startServerSync({ store, path, onStatus, onShareEnded, onFirstSync, checkSession }: Options) {
  const base = getServerUrl();
  if (!base) {
    onStatus('off');
    return () => {};
  }
  const url = `${base.replace(/^http/, 'ws')}/sync/${path}`;
  let stopped = false;
  let failures = 0;
  let firstDone = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let socket: WebSocket | undefined;
  let synchronizer: Awaited<ReturnType<typeof createWsSynchronizer>> | undefined;

  const retryLater = () => {
    if (stopped) return;
    onStatus('offline');
    clearTimeout(timer);
    // 2s, 4s, 8s ... up to a minute.
    timer = setTimeout(connect, Math.min(60_000, 2000 * 2 ** Math.min(failures++, 5)));
  };

  const drop = () => {
    const s = synchronizer;
    synchronizer = undefined;
    socket = undefined;
    s?.destroy().catch(() => {});
  };

  async function connect() {
    if (stopped || socket) return;
    clearTimeout(timer);
    onStatus('connecting');
    try {
      const ws = await openSocket(url);
      if (stopped) return void ws.close();
      socket = ws;
      ws.onerror = null;
      ws.onclose = async (event) => {
        drop();
        if (stopped) return;
        if (event.code === CLOSE_ACCOUNT_DELETED) return void onStatus('deleted');
        if (event.code === CLOSE_SHARE_ENDED && onShareEnded) {
          stopped = true;
          return void onShareEnded();
        }
        if (event.code === CLOSE_UNAUTHORIZED && !(await checkSession().catch(() => true))) {
          return void onStatus('signed-out');
        }
        retryLater();
      };
      synchronizer = await createWsSynchronizer(store, ws, 5);
      await synchronizer.startSync();
      if (stopped || socket !== ws) return;
      failures = 0;
      onStatus('synced');
      if (!firstDone) {
        firstDone = true;
        onFirstSync?.();
      }
    } catch {
      drop();
      retryLater();
    }
  }

  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active' && !socket) {
      failures = 0;
      connect();
    }
  });

  connect();

  return () => {
    stopped = true;
    clearTimeout(timer);
    appState.remove();
    const ws = socket;
    drop();
    ws?.close();
  };
}
