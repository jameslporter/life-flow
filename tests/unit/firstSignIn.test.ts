import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMergeableStore, type MergeableStore } from 'tinybase/mergeable-store';

import {
  addDeviceTasksToAccount,
  defaultDeviceSelection,
  removeAddedTasks,
  shouldAskAboutDeviceTasks,
  STARTER_TASKS,
  untouchedStarterIds,
} from '../../src/lib/firstSignIn.ts';

// What a device's first sign-in puts into the account: only the tasks the person ticked on
// the choose-tasks screen, with their check-offs.

let next = 0;

function task(store: MergeableStore, title: string, group: string, days: number[], id = `task-${++next}`) {
  store.setRow('tasks', id, { title, group, scheduleKind: 'weekly', days: [...days].sort().join(''), sortKey: 'a0', createdAt: next });
  return id;
}

function check(store: MergeableStore, taskId: string, day: string) {
  store.setRow('checks', `${taskId}|${day}`, { taskId, day, state: 'done', by: 'local', at: 1 });
}

/** A signed-out device with the starter tasks, as a new install has. */
function deviceWithStarters(): MergeableStore {
  const store = createMergeableStore();
  for (const [title, group, days] of STARTER_TASKS) task(store, title, group, days);
  return store;
}

const titles = (store: MergeableStore) => store.getRowIds('tasks').map((id) => store.getCell('tasks', id, 'title')).sort();
const idOf = (store: MergeableStore, title: string) =>
  store.getRowIds('tasks').find((id) => store.getCell('tasks', id, 'title') === title)!;

test('a device with only untouched starter tasks is not asked about', () => {
  const device = deviceWithStarters();
  assert.equal(untouchedStarterIds(device).size, STARTER_TASKS.length);
  assert.equal(shouldAskAboutDeviceTasks(device), false);
  assert.equal(shouldAskAboutDeviceTasks(createMergeableStore()), false);
});

test('a device with tasks of its own is asked about, with those ticked and starters not', () => {
  const device = deviceWithStarters();
  const mine = task(device, 'Walk the dog', 'evening', [1, 3]);
  // A starter that was checked off counts as the person's own.
  const water = idOf(device, 'Drink a glass of water');
  check(device, water, '2026-12-14');
  // So does an edited one.
  const stretch = idOf(device, 'Stretch for 5 minutes');
  device.setCell('tasks', stretch, 'title', 'Stretch for 10 minutes');

  assert.equal(shouldAskAboutDeviceTasks(device), true);
  assert.deepEqual(new Set(defaultDeviceSelection(device)), new Set([mine, water, stretch]));
  assert.equal(untouchedStarterIds(device).size, STARTER_TASKS.length - 2);
});

test('only the chosen tasks and their check-offs go into the account', () => {
  const device = deviceWithStarters();
  const mine = task(device, 'Walk the dog', 'evening', [1, 3]);
  const other = task(device, 'Water the plants', 'morning', [6]);
  check(device, mine, '2026-12-14');
  check(device, other, '2026-12-14');

  const account = createMergeableStore();
  const heldBack = addDeviceTasksToAccount(account, device, [mine]);

  assert.deepEqual(titles(account), ['Walk the dog']);
  assert.deepEqual(account.getRow('tasks', mine), device.getRow('tasks', mine));
  assert.deepEqual(account.getRowIds('checks'), [`${mine}|2026-12-14`]);
  // The untouched starters were left out, so a brand-new account gets them after its first sync.
  assert.equal(heldBack, true);
});

test('choosing nothing adds nothing', () => {
  const device = deviceWithStarters();
  task(device, 'Walk the dog', 'evening', [1]);
  const account = createMergeableStore();
  addDeviceTasksToAccount(account, device, []);
  assert.deepEqual(account.getRowIds('tasks'), []);
});

test('ticking every starter means none are held back', () => {
  const device = deviceWithStarters();
  const account = createMergeableStore();
  assert.equal(addDeviceTasksToAccount(account, device, device.getRowIds('tasks')), false);
  assert.equal(account.getRowIds('tasks').length, STARTER_TASKS.length);
});

test('added tasks leave the device list, which is kept only while it holds tasks worth keeping', () => {
  const device = deviceWithStarters();
  const mine = task(device, 'Walk the dog', 'evening', [1]);
  const skipped = task(device, 'Old chore', 'work', [2]);
  check(device, mine, '2026-12-14');

  // One of the person's tasks was left out, so the device keeps its own list for after sign-out.
  assert.equal(removeAddedTasks(device, [mine]), true);
  assert.ok(titles(device).includes('Old chore'));
  assert.ok(!titles(device).includes('Walk the dog'));
  assert.deepEqual(device.getRowIds('checks'), []);

  // Once only untouched starters are left, the list isn't worth keeping.
  assert.equal(removeAddedTasks(device, [skipped]), false);
});

test('a task picked again after an earlier sign-in removed it still syncs in', async () => {
  // The account holds a delete of the task, newer than the task itself: an earlier sign-in on
  // this device took it and later the person deleted it, or signed out and in again.
  const device = createMergeableStore();
  const id = task(device, 'Walk the dog', 'evening', [1]);
  const server = createMergeableStore();
  server.applyMergeableChanges(device.getMergeableContent());
  server.delRow('tasks', id);
  await new Promise((resolve) => setTimeout(resolve, 5));

  const account = createMergeableStore();
  addDeviceTasksToAccount(account, device, [id]);
  account.applyMergeableChanges(server.getMergeableContent());
  assert.deepEqual(titles(account), ['Walk the dog']);
});

test('the account keeps what it already had', () => {
  const account = createMergeableStore();
  task(account, 'From the phone', 'work', [1]);
  const device = createMergeableStore();
  const mine = task(device, 'From the web', 'work', [2]);
  addDeviceTasksToAccount(account, device, [mine]);
  assert.deepEqual(titles(account), ['From the phone', 'From the web']);
});

test('rows with an unknown group are neither asked about nor offered', () => {
  const device = deviceWithStarters();
  task(device, 'Broken', 'night', [1]);
  assert.equal(shouldAskAboutDeviceTasks(device), false);
  assert.deepEqual(defaultDeviceSelection(device), []);
});
