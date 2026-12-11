import type { MergeableStore } from 'tinybase/mergeable-store';
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { createLocalPersister } from 'tinybase/persisters/persister-browser';
import { createBroadcastChannelSynchronizer } from 'tinybase/synchronizers/synchronizer-broadcast-channel';

/**
 * Web: saves a list's store to the browser's IndexedDB, one database per list. IndexedDB
 * works in every tab at once, needs no special server headers and is kept until the
 * person clears the site's data. Browsers without it (some private modes) fall back to
 * localStorage so the app still works.
 */
export async function createListPersister(store: MergeableStore, listId: string) {
  const name = `life-flow/list/${listId}`;
  if (typeof indexedDB === 'undefined') {
    console.warn('[life-flow] This browser has no IndexedDB here; saving to localStorage instead.');
    return createLocalPersister(store, name);
  }
  return createIndexedDbPersister(store, name);
}

/**
 * Web: keeps every open tab's copy of a list in step. Each tab saves its whole store, so
 * without this a tab that hadn't seen another tab's edit would write over it. The tabs
 * merge each other's changes cell by cell (newest edit wins), then each saves the merged
 * result.
 */
export async function startTabSync(store: MergeableStore, listId: string) {
  if (typeof BroadcastChannel === 'undefined') return;
  const synchronizer = createBroadcastChannelSynchronizer(store, `life-flow/list/${listId}`);
  await synchronizer.startSync();
}
