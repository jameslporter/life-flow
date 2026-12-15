import { openDatabaseSync } from 'expo-sqlite';
import type { MergeableStore } from 'tinybase/mergeable-store';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite';

/** One table per list (and per account, see storageKey in data.ts): list_personal, list_<user id>_personal. */
const tableFor = (key: string) => `list_${key.replace(/[^A-Za-z0-9]/g, '_')}`;

/** Saves a list's store to the app's SQLite database. */
export async function createListPersister(store: MergeableStore, key: string) {
  return createExpoSqlitePersister(store, openDatabaseSync('life-flow.db'), tableFor(key));
}

/** Removes a list's saved copy from this phone, e.g. after signing out. */
export async function deleteListStorage(key: string) {
  await openDatabaseSync('life-flow.db').execAsync(`DROP TABLE IF EXISTS "${tableFor(key)}"`);
}

/** Phones run one copy of the app, so there are no tabs to keep in step. */
export async function startTabSync(_store: MergeableStore, _key: string) {
  return undefined;
}
