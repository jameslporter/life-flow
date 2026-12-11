import { openDatabaseAsync } from 'expo-sqlite';
import type { MergeableStore } from 'tinybase/mergeable-store';
import { createLocalPersister } from 'tinybase/persisters/persister-browser';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite';

/**
 * Web: saves a list's store to expo-sqlite, like the phones, one table per list.
 * expo-sqlite keeps the database in the browser's origin private file system (OPFS),
 * through a web worker that holds the file exclusively, so only one tab at a time can
 * open it. Only async calls are used: the sync ones need a cross-origin isolated page
 * and can't run before the worker has loaded. The server still sends the isolation
 * headers (see docs/self-hosting.md).
 *
 * Browsers without OPFS, or a page served over plain http (OPFS needs a secure
 * context), fall back to localStorage so the app still works.
 */
export async function createListPersister(store: MergeableStore, listId: string) {
  if (!canUseOpfs()) {
    console.warn('[life-flow] This browser has no private file system here; saving to localStorage instead.');
    return createLocalPersister(store, `life-flow/list/${listId}`);
  }
  const db = await openDatabaseAsync('life-flow.db');
  return createExpoSqlitePersister(store, db, `list_${listId}`);
}

function canUseOpfs(): boolean {
  const g = globalThis as { isSecureContext?: boolean; navigator?: { storage?: { getDirectory?: unknown } } };
  return g.isSecureContext === true && typeof g.navigator?.storage?.getDirectory === 'function';
}
