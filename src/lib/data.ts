import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { createMergeableStore, type MergeableStore } from 'tinybase/mergeable-store';

import { STARTER_TASKS } from './firstSignIn';
import { loadLegacy, markLegacyImported, type LegacyData } from './persist';
import { createListPersister, deleteListStorage, startTabSync } from './persister';
import { GROUPS, Group, Schedule, Task, WEEKDAYS } from './types';

/**
 * Task data lives in TinyBase MergeableStores, one per list, saved to expo-sqlite on the
 * phones and to IndexedDB on the web (see persister.ts). A MergeableStore keeps a timestamp
 * for every cell, so open tabs and, once signed in, other devices (see serverSync.ts)
 * merge their edits cell by cell.
 */

/**
 * Everyone's private list. A person who shares tasks with someone also has a shared list,
 * in its own store, whose listId is sharedListKey(id) (see sharedLists.ts).
 */
export const PERSONAL_LIST = 'personal';

/**
 * Whose copy of the data: a signed-in account's user id, or null on a device that isn't
 * signed in. Each has its own saved copy, so signing out never leaves deletions behind
 * that a later sign-in could sync to the account.
 */
export type Scope = string | null;

export const storageKey = (scope: Scope, listId: string) => (scope ? `${scope}/${listId}` : listId);

export const TABLES_SCHEMA = {
  tasks: {
    title: { type: 'string', default: '' },
    group: { type: 'string', default: 'morning' },
    scheduleKind: { type: 'string', default: 'weekly' },
    /** Weekly days as digits, 0 = Sunday ... 6 = Saturday, e.g. '12345'. */
    days: { type: 'string', default: '12345' },
    /** A one-off task's day, 'YYYY-MM-DD'. */
    date: { type: 'string', default: '' },
    sortKey: { type: 'string', default: 'a0' },
    createdAt: { type: 'number', default: 0 },
    /**
     * Shared lists only: who does the task. '' means either of the two people, and one
     * check-off counts for both; otherwise it's that person's user id. Always '' in Personal.
     */
    assignee: { type: 'string', default: '' },
  },
  checks: {
    taskId: { type: 'string', default: '' },
    day: { type: 'string', default: '' },
    state: { type: 'string', default: 'open' },
    /** Who checked it: the account's user id when signed in, 'local' otherwise. */
    by: { type: 'string', default: 'local' },
    /** When it was checked, in ms. */
    at: { type: 'number', default: 0 },
  },
} as const;

export const VALUES_SCHEMA = {
  listName: { type: 'string', default: 'Personal' },
  /** Set once the store has been seeded or migrated from v1. */
  initialized: { type: 'boolean', default: false },
} as const;

/** dateKey -> ids of the tasks done that day. */
export type Completions = Record<string, string[]>;

export type DoneChange = { taskId: string; day: string; done: boolean };

export type TaskInput = { title: string; group: Group; schedule: Schedule };

type Persister = Awaited<ReturnType<typeof createListPersister>>;
type TabSync = Awaited<ReturnType<typeof startTabSync>>;

export type Db = {
  scope: Scope;
  listId: string;
  store: MergeableStore;
  persister: Persister;
  tabSync: Promise<TabSync>;
};

const opening = new Map<string, Promise<Db>>();

/**
 * Opens one of a scope's lists once per JS runtime: loads it, migrates or seeds it, then
 * auto-saves. Signed out, a new device's Personal list gets the v1 data or the starter tasks.
 * An account's copy starts empty: its tasks come from the device's merge on first sign-in and
 * the server. A shared list (only ever opened signed in) starts empty too.
 */
export function openDb(scope: Scope, listId: string = PERSONAL_LIST): Promise<Db> {
  const key = storageKey(scope, listId);
  let promise = opening.get(key);
  if (!promise) {
    promise = open(scope, listId).catch((e) => {
      opening.delete(key);
      throw e;
    });
    opening.set(key, promise);
  }
  return promise;
}

async function open(scope: Scope, listId: string): Promise<Db> {
  const key = storageKey(scope, listId);
  const store = createMergeableStore();
  store.setSchema(TABLES_SCHEMA, VALUES_SCHEMA);
  const persister = await createListPersister(store, key);
  // Load before saving, so an empty in-memory store never overwrites saved data.
  await persister.load();
  if (!store.getValue('initialized')) {
    const legacy = scope === null && listId === PERSONAL_LIST ? await loadLegacy() : null;
    store.transaction(() => {
      if (legacy) importLegacy(store, legacy);
      else if (scope === null && listId === PERSONAL_LIST) seed(store);
      store.setValue('initialized', true);
    });
    if (legacy) await markLegacyImported();
  }
  await persister.startAutoSave();
  // Not awaited: with no other tab open, the first sync waits for a reply that never comes.
  const tabSync = startTabSync(store, key).catch((e) => {
    console.warn('[life-flow] Tab sync failed', e);
    return undefined;
  });
  return { scope, listId, store, persister, tabSync };
}

/** Stops saving a scope's list. With `deleteSaved`, also removes its saved copy from the device. */
export async function closeDb(db: Db, { deleteSaved = false } = {}) {
  const key = storageKey(db.scope, db.listId);
  opening.delete(key);
  await (await db.tabSync)?.destroy();
  await db.persister.destroy();
  if (deleteSaved) await deleteListStorage(key);
}

/** A UUIDv7: time ordered, so ids made on different devices never collide and sort by creation. */
export function newId(now = Date.now()): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  let ms = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const GROUP_KEYS = GROUPS.map((g) => g.key) as string[];

function scheduleCells(schedule: Schedule): Record<string, string> {
  return schedule.kind === 'weekly'
    ? { scheduleKind: 'weekly', days: [...schedule.days].sort().join('') }
    : { scheduleKind: 'once', date: schedule.date };
}

/** All of a list's tasks, ordered by their sort key (screens filter by group). */
export function readTasks(store: MergeableStore, listId: string = PERSONAL_LIST): Task[] {
  const tasks: Task[] = [];
  store.forEachRow('tasks', (id) => {
    const row = store.getRow('tasks', id);
    const group = String(row.group);
    if (!GROUP_KEYS.includes(group)) return;
    const schedule: Schedule =
      row.scheduleKind === 'once' && row.date
        ? { kind: 'once', date: String(row.date) }
        : { kind: 'weekly', days: String(row.days ?? '').split('').map(Number).filter((d) => d >= 0 && d <= 6) };
    tasks.push({
      id,
      listId,
      assignee: listId === PERSONAL_LIST ? '' : String(row.assignee ?? ''),
      title: String(row.title ?? ''),
      group: group as Group,
      schedule,
      sortKey: String(row.sortKey ?? 'a0'),
      createdAt: Number(row.createdAt ?? 0),
    });
  });
  return tasks.sort(bySortKey);
}

export const bySortKey = (a: Task, b: Task) =>
  a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : 1;

/** Done check-offs by day, the shape the screens and widgets use. Adds to `out` when given. */
export function readCompletions(store: MergeableStore, out: Completions = {}): Completions {
  store.forEachRow('checks', (id) => {
    const row = store.getRow('checks', id);
    if (row.state !== 'done') return;
    const day = String(row.day);
    (out[day] ??= []).push(String(row.taskId));
  });
  return out;
}

/** Who checked off each done task, by checkId: a user id, or 'local'. */
export function readCheckedBy(store: MergeableStore, out: Record<string, string> = {}): Record<string, string> {
  store.forEachRow('checks', (id) => {
    if (store.getCell('checks', id, 'state') === 'done') out[id] = String(store.getCell('checks', id, 'by') ?? 'local');
  });
  return out;
}

function groupTasks(store: MergeableStore, group: Group) {
  return readTasks(store).filter((t) => t.group === group);
}

/**
 * Adds a task at the end of its group. `after` is the last sort key in that group across all
 * the person's lists, so a task added to one list still lands after the other list's tasks.
 */
export function addTask(
  store: MergeableStore,
  input: TaskInput,
  now = Date.now(),
  { assignee = '', after }: { assignee?: string; after?: string | null } = {}
): string {
  const id = newId(now);
  const last = after !== undefined ? after : (groupTasks(store, input.group).at(-1)?.sortKey ?? null);
  store.setRow('tasks', id, {
    title: input.title,
    group: input.group,
    ...scheduleCells(input.schedule),
    sortKey: safeKeyBetween(last, null),
    createdAt: now,
    ...(assignee ? { assignee } : {}),
  });
  return id;
}

/**
 * Writes only the cells that changed, so concurrent edits to other fields survive a merge.
 * `after` works as for addTask, for a task moved to another group.
 */
export function updateTask(
  store: MergeableStore,
  id: string,
  input: Partial<TaskInput>,
  { assignee, after }: { assignee?: string; after?: string | null } = {}
) {
  if (!store.hasRow('tasks', id)) return;
  store.transaction(() => {
    if (input.title !== undefined) store.setCell('tasks', id, 'title', input.title);
    if (input.schedule) store.setPartialRow('tasks', id, scheduleCells(input.schedule));
    if (assignee !== undefined && assignee !== store.getCell('tasks', id, 'assignee')) {
      store.setCell('tasks', id, 'assignee', assignee);
    }
    if (input.group !== undefined && input.group !== store.getCell('tasks', id, 'group')) {
      // Moving to another group puts the task at the end of that group.
      const last = after !== undefined ? after : (groupTasks(store, input.group).at(-1)?.sortKey ?? null);
      store.setPartialRow('tasks', id, { group: input.group, sortKey: safeKeyBetween(last, null) });
    }
  });
}

export function deleteTask(store: MergeableStore, id: string) {
  store.transaction(() => {
    store.delRow('tasks', id);
    store.forEachRow('checks', (checkId) => {
      if (store.getCell('checks', checkId, 'taskId') === id) store.delRow('checks', checkId);
    });
  });
}

function safeKeyBetween(a: string | null, b: string | null) {
  try {
    return generateKeyBetween(a, b);
  } catch {
    return generateKeyBetween(null, null);
  }
}

export const checkId = (taskId: string, day: string) => `${taskId}|${day}`;

/** Applies check-offs from the app, widgets or Live Activity. Unchanged ones are skipped. */
export function applyDone(store: MergeableStore, changes: DoneChange[], by = 'local', now = Date.now()) {
  if (changes.length === 0) return;
  store.transaction(() => {
    for (const { taskId, day, done } of changes) {
      const id = checkId(taskId, day);
      const current = store.getCell('checks', id, 'state') ?? 'open';
      const next = done ? 'done' : 'open';
      if (current === next) continue;
      store.setRow('checks', id, { taskId, day, state: next, by, at: now });
    }
  });
}

function importLegacy(store: MergeableStore, legacy: LegacyData) {
  const now = Date.now();
  for (const group of GROUP_KEYS) {
    const inGroup = (legacy.tasks ?? []).filter((t) => t.group === group);
    const keys = generateNKeysBetween(null, null, inGroup.length);
    inGroup.forEach((t, i) => {
      store.setRow('tasks', t.id, {
        title: t.title,
        group,
        ...scheduleCells({ kind: 'weekly', days: t.days ?? WEEKDAYS }),
        sortKey: keys[i],
        createdAt: t.createdAt ?? now,
      });
    });
  }
  for (const [day, ids] of Object.entries(legacy.completions ?? {})) {
    for (const taskId of ids) {
      if (!store.hasRow('tasks', taskId)) continue;
      store.setRow('checks', checkId(taskId, day), { taskId, day, state: 'done', by: 'local', at: now });
    }
  }
}

function seed(store: MergeableStore) {
  STARTER_TASKS.forEach(([title, group, days], i) =>
    addTask(store, { title, group, schedule: { kind: 'weekly', days } }, Date.now() + i)
  );
}

/**
 * After the first sync of an account that a device held its starter tasks back from: a new
 * account with no tasks at all gets the starters, so the list isn't left empty. An account
 * that already has tasks keeps just those.
 */
export function seedIfEmpty(store: MergeableStore): boolean {
  if (readTasks(store).length > 0) return false;
  store.transaction(() => seed(store));
  return true;
}
