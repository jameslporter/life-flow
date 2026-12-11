import type { MergeableStore } from 'tinybase/mergeable-store';
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { createLocalPersister } from 'tinybase/persisters/persister-browser';
import { createBroadcastChannelSynchronizer } from 'tinybase/synchronizers/synchronizer-broadcast-channel';

const nameFor = (key: string) => `life-flow/list/${key}`;

/**
 * Web: saves a list's store to the browser's IndexedDB, one database per list (and per
 * account, see storageKey in data.ts). IndexedDB works in every tab at once, needs no
 * special server headers and is kept until the person clears the site's data. Browsers
 * without it (some private modes) fall back to localStorage so the app still works.
 */
export async function createListPersister(store: MergeableStore, key: string) {
  if (typeof indexedDB === 'undefined') {
    console.warn('[life-flow] This browser has no IndexedDB here; saving to localStorage instead.');
    return createLocalPersister(store, nameFor(key));
  }
  return createIndexedDbPersister(store, nameFor(key));
}

/** Removes a list's saved copy from this browser, e.g. after signing out. */
export async function deleteListStorage(key: string) {
  try {
    localStorage.removeItem(nameFor(key));
  } catch {
    // No localStorage here: nothing was saved there.
  }
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(nameFor(key));
    request.onsuccess = request.onerror = () => resolve();
    // Another tab still has it open; it reloads when it hears about the sign-out and
    // the delete finishes then. Don't wait for that.
    request.onblocked = () => resolve();
  });
}

/**
 * Web: keeps every open tab's copy of a list in step. Each tab saves its whole store, so
 * without this a tab that hadn't seen another tab's edit would write over it. The tabs
 * merge each other's changes cell by cell (newest edit wins), then each saves the merged
 * result.
 */
export async function startTabSync(store: MergeableStore, key: string) {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const synchronizer = createBroadcastChannelSynchronizer(store, nameFor(key));
  await synchronizer.startSync();
  return synchronizer;
}
