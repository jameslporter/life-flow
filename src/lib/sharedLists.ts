import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import type { MergeableStore } from 'tinybase/mergeable-store';

/**
 * Tasks two people share (server/src/sharing.ts). Each person keeps their own Personal list,
 * and the two of them also have one shared list. A task in the shared list is either for both
 * of them, so either one can check it off for the day, or assigned to one of them, which the
 * task's `assignee` cell holds: '' for both, otherwise that person's user id.
 *
 * Like firstSignIn.ts, this file has no imports from the rest of the app, so the unit tests
 * can load it straight into Node (tests/unit/sharedLists.test.ts).
 */

/** The local list id of a shared list: its storage key and the Task's listId. */
export const sharedListKey = (sharedId: string) => `shared-${sharedId}`;

/** Who does a task, from the point of view of the person looking at it. */
export type Who = 'me' | 'both' | 'partner';

type TaskLike = { listId: string; assignee: string };

/** Personal-list tasks are always the person's own. */
export function whoDoes(task: TaskLike, me: string | null): Who {
  if (task.listId === 'personal') return 'me';
  if (task.assignee === '') return 'both';
  return task.assignee === me ? 'me' : 'partner';
}

/** Whether a task belongs on the person's Today, widgets and reminders. */
export const isForMe = (task: TaskLike, me: string | null) => whoDoes(task, me) !== 'partner';

/** The `assignee` cell for a choice of who does a shared-list task. */
export function assigneeFor(who: Who, me: string, partner: string): string {
  return who === 'both' ? '' : who === 'me' ? me : partner;
}

/**
 * Copies a task and its check-offs from one list's store to another, then removes them from
 * the first. Written as new edits, so the copy can't lose to an older deletion of the same
 * task in the target store. `cells` changes the copied task, e.g. its assignee.
 */
export function moveTaskBetweenLists(
  from: MergeableStore,
  to: MergeableStore,
  taskId: string,
  cells: Record<string, string | number> = {}
) {
  if (!from.hasRow('tasks', taskId)) return;
  to.transaction(() => {
    to.setRow('tasks', taskId, { ...from.getRow('tasks', taskId), ...cells });
    from.forEachRow('checks', (id) => {
      const row = from.getRow('checks', id);
      if (row.taskId === taskId) to.setRow('checks', id, row);
    });
  });
  from.transaction(() => {
    from.delRow('tasks', taskId);
    from.forEachRow('checks', (id) => {
      if (from.getCell('checks', id, 'taskId') === taskId) from.delRow('checks', id);
    });
  });
}

/**
 * When the two people stop sharing (or the other one deletes their account), each keeps the
 * shared tasks that were theirs to do, or both people's, by copying them into their Personal
 * list with their check-offs. Tasks the other person was doing go with them. Returns how
 * many tasks were kept.
 */
export function keepMySharedTasks(shared: MergeableStore, personal: MergeableStore, me: string): number {
  const keep = shared
    .getRowIds('tasks')
    .filter((id) => {
      const assignee = String(shared.getCell('tasks', id, 'assignee') ?? '');
      return assignee === '' || assignee === me;
    })
    .filter((id) => !personal.hasRow('tasks', id));
  const kept = new Set(keep);
  personal.transaction(() => {
    for (const id of keep) {
      // Every cell is written, the assignee as '' rather than left out: a task once deleted
      // from the Personal list would otherwise keep an empty cell that a later sync drops it over.
      personal.setRow('tasks', id, { ...shared.getRow('tasks', id), assignee: '' });
    }
    shared.forEachRow('checks', (id) => {
      const row = shared.getRow('checks', id);
      if (kept.has(String(row.taskId))) personal.setRow('checks', id, row);
    });
  });
  return keep.length;
}

/** A task in a group as All tasks shows it, with the store it lives in. */
export type Placed = { id: string; sortKey: string; store: MergeableStore };

/**
 * Moves a task within its group when the group mixes tasks from the Personal and shared lists.
 * Both lists' sort keys come from the same range, so the group's order is just the tasks
 * sorted by key; only the moved task gets a new key, in its own store.
 */
export function moveInMixedGroup(items: Placed[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return;
  const moved = items[from];
  const rest = items.filter((_, i) => i !== from);
  const before = rest[to - 1]?.sortKey ?? null;
  const after = rest[to]?.sortKey ?? null;
  if (before !== null && after !== null && before >= after) {
    // Two devices made the same key: give the whole group fresh keys in the new order.
    rest.splice(to, 0, moved);
    const keys = generateNKeysBetween(null, null, rest.length);
    rest.forEach((t, i) => t.store.setCell('tasks', t.id, 'sortKey', keys[i]));
    return;
  }
  moved.store.setCell('tasks', moved.id, 'sortKey', generateKeyBetween(before, after));
}

/**
 * A few words on who does a shared-list task, for the line under its title; null for a
 * Personal task, which is always the person's own.
 */
export function whoLabel(task: TaskLike, me: string | null, partnerName: string): string | null {
  if (task.listId === 'personal') return null;
  switch (whoDoes(task, me)) {
    case 'both':
      return `You and ${partnerName}`;
    case 'partner':
      return `${partnerName}’s`;
    case 'me':
      return `Yours, shared with ${partnerName}`;
  }
}
