import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMergeableStore, type MergeableStore } from 'tinybase/mergeable-store';

import {
  assigneeFor,
  isForMe,
  keepMySharedTasks,
  moveInMixedGroup,
  moveTaskBetweenLists,
  sharedListKey,
  whoDoes,
  whoLabel,
} from '../../src/lib/sharedLists.ts';

// Tasks two people share: who each one is for, moving a task into the shared list, keeping
// your tasks when sharing ends, and ordering a group that mixes both lists.

const JIM = 'jim-id';
const KAT = 'kat-id';
const SHARED = sharedListKey('0123456789abcdef0123456789abcdef');

function task(store: MergeableStore, id: string, cells: Record<string, string | number> = {}) {
  store.setRow('tasks', id, { title: id, group: 'morning', scheduleKind: 'weekly', days: '12345', sortKey: 'a0', createdAt: 1, ...cells });
  return id;
}

function check(store: MergeableStore, taskId: string, day: string, by: string) {
  store.setRow('checks', `${taskId}|${day}`, { taskId, day, state: 'done', by, at: 1 });
}

test('who does a task, from each person’s side', () => {
  const personal = { listId: 'personal', assignee: '' };
  const both = { listId: SHARED, assignee: '' };
  const forKat = { listId: SHARED, assignee: KAT };
  assert.equal(whoDoes(personal, JIM), 'me');
  assert.equal(whoDoes(both, JIM), 'both');
  assert.equal(whoDoes(forKat, JIM), 'partner');
  assert.equal(whoDoes(forKat, KAT), 'me');

  // Today, widgets and reminders: your own, both people's, and the ones given to you.
  assert.ok(isForMe(personal, JIM));
  assert.ok(isForMe(both, JIM));
  assert.ok(!isForMe(forKat, JIM));
  assert.ok(isForMe(forKat, KAT));

  assert.equal(assigneeFor('both', JIM, KAT), '');
  assert.equal(assigneeFor('me', JIM, KAT), JIM);
  assert.equal(assigneeFor('partner', JIM, KAT), KAT);

  assert.equal(whoLabel(personal, JIM, 'Kat'), null);
  assert.equal(whoLabel(both, JIM, 'Kat'), 'You and Kat');
  assert.equal(whoLabel(forKat, JIM, 'Kat'), 'Kat’s');
  assert.equal(whoLabel(forKat, KAT, 'Jim'), 'Yours, shared with Jim');
});

test('giving a Personal task to the other person moves it, with its check-offs, into the shared list', () => {
  const personal = createMergeableStore();
  const shared = createMergeableStore();
  task(personal, 'bins');
  task(personal, 'mine');
  check(personal, 'bins', '2026-12-14', JIM);
  check(personal, 'mine', '2026-12-14', JIM);

  moveTaskBetweenLists(personal, shared, 'bins', { assignee: KAT });

  assert.deepEqual(personal.getRowIds('tasks'), ['mine']);
  assert.deepEqual(personal.getRowIds('checks'), ['mine|2026-12-14']);
  assert.equal(shared.getCell('tasks', 'bins', 'assignee'), KAT);
  assert.equal(shared.getCell('tasks', 'bins', 'title'), 'bins');
  assert.equal(shared.getCell('checks', 'bins|2026-12-14', 'state'), 'done');
});

test('a task moved into the shared list beats an older deletion of the same task there', () => {
  const personal = createMergeableStore();
  const shared = createMergeableStore();
  task(shared, 'bins');
  shared.delRow('tasks', 'bins');
  task(personal, 'bins');
  moveTaskBetweenLists(personal, shared, 'bins', { assignee: '' });

  // The other person's copy, which saw the deletion, merges with this one.
  const theirs = createMergeableStore();
  theirs.merge(shared);
  assert.ok(theirs.hasRow('tasks', 'bins'));
});

test('when sharing ends, each person keeps what was theirs or both people’s', () => {
  const shared = createMergeableStore();
  task(shared, 'both', { assignee: '' });
  task(shared, 'jims', { assignee: JIM });
  task(shared, 'kats', { assignee: KAT });
  check(shared, 'both', '2026-12-14', KAT);
  check(shared, 'kats', '2026-12-14', KAT);

  const jimPersonal = createMergeableStore();
  task(jimPersonal, 'own');
  assert.equal(keepMySharedTasks(shared, jimPersonal, JIM), 2);
  assert.deepEqual(jimPersonal.getRowIds('tasks').sort(), ['both', 'jims', 'own']);
  assert.equal(jimPersonal.getCell('tasks', 'jims', 'assignee'), '');
  // The check-off Kat made on a task they both had comes along; Kat's own task doesn't.
  assert.deepEqual(jimPersonal.getRowIds('checks'), ['both|2026-12-14']);

  const katPersonal = createMergeableStore();
  assert.equal(keepMySharedTasks(shared, katPersonal, KAT), 2);
  assert.deepEqual(katPersonal.getRowIds('tasks').sort(), ['both', 'kats']);
});

test('a task moved into the shared list comes back whole when sharing ends, and survives a sync', () => {
  // The app's lists have a schema with defaults, which is what made a half-written row vanish.
  const schema = {
    tasks: { title: { type: 'string', default: '' }, assignee: { type: 'string', default: '' } },
  } as const;
  const withSchema = () => createMergeableStore().setTablesSchema(schema);
  const personal = withSchema();
  const shared = withSchema();
  personal.setRow('tasks', 'dentist', { title: 'Call the dentist' });
  moveTaskBetweenLists(personal, shared, 'dentist', { assignee: '' });
  assert.equal(keepMySharedTasks(shared, personal, JIM), 1);

  // Another device (or the server) picking the list up by syncing, and by loading it.
  const synced = withSchema();
  synced.merge(personal);
  assert.equal(synced.getCell('tasks', 'dentist', 'title'), 'Call the dentist');
  const loaded = withSchema();
  loaded.setMergeableContent(JSON.parse(JSON.stringify(personal.getMergeableContent())));
  assert.equal(loaded.getCell('tasks', 'dentist', 'title'), 'Call the dentist');
});

test('reordering a group that mixes Personal and shared tasks', () => {
  const personal = createMergeableStore();
  const shared = createMergeableStore();
  task(personal, 'p1', { sortKey: 'a0' });
  task(shared, 's1', { sortKey: 'a1' });
  task(personal, 'p2', { sortKey: 'a2' });
  const placed = () =>
    [
      ...personal.getRowIds('tasks').map((id) => ({ id, store: personal })),
      ...shared.getRowIds('tasks').map((id) => ({ id, store: shared })),
    ]
      .map((t) => ({ ...t, sortKey: String(t.store.getCell('tasks', t.id, 'sortKey')) }))
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));

  // The shared task to the top: only it gets a new key, in its own list.
  moveInMixedGroup(placed(), 1, 0);
  assert.deepEqual(placed().map((t) => t.id), ['s1', 'p1', 'p2']);
  assert.equal(personal.getCell('tasks', 'p1', 'sortKey'), 'a0');

  // A Personal task between two others.
  moveInMixedGroup(placed(), 2, 1);
  assert.deepEqual(placed().map((t) => t.id), ['s1', 'p2', 'p1']);

  // Two devices made the same key: the whole group gets fresh keys in the new order.
  shared.setCell('tasks', 's1', 'sortKey', 'b0');
  personal.setCell('tasks', 'p2', 'sortKey', 'b0');
  personal.setCell('tasks', 'p1', 'sortKey', 'b0');
  const items = [
    { id: 's1', sortKey: 'b0', store: shared },
    { id: 'p2', sortKey: 'b0', store: personal },
    { id: 'p1', sortKey: 'b0', store: personal },
  ];
  moveInMixedGroup(items, 0, 1);
  assert.deepEqual(placed().map((t) => t.id), ['p2', 's1', 'p1']);
});
