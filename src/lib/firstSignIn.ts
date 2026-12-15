import type { MergeableStore } from 'tinybase/mergeable-store';

/**
 * What a device's first sign-in puts into the account. The person picks which of the device's
 * tasks go in (src/app/auth/choose-tasks.tsx); this file does the picking's data work.
 *
 * It has no imports from the rest of the app, so the unit tests can load it straight into
 * Node (tests/unit/firstSignIn.test.ts).
 */

type StarterGroup = 'morning' | 'work' | 'evening';

const GROUP_KEYS: StarterGroup[] = ['morning', 'work', 'evening'];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];

/** The tasks a new, signed-out device starts with. */
export const STARTER_TASKS: [title: string, group: StarterGroup, days: number[]][] = [
  ['Drink a glass of water', 'morning', EVERY_DAY],
  ['Stretch for 5 minutes', 'morning', WEEKDAYS],
  ['Review the day’s calendar', 'work', WEEKDAYS],
  ['Pick the top 3 priorities', 'work', WEEKDAYS],
  ['Plan tomorrow', 'evening', WEEKDAYS],
  ['Read for 20 minutes', 'evening', EVERY_DAY],
];

/** Ids of the tasks the app shows (a row with an unknown group is never shown). */
function taskIds(store: MergeableStore): string[] {
  return store.getRowIds('tasks').filter((id) => GROUP_KEYS.includes(store.getCell('tasks', id, 'group') as StarterGroup));
}

/** A starter task nobody has edited or checked off. */
export function isUntouchedStarter(store: MergeableStore, id: string): boolean {
  const row = store.getRow('tasks', id);
  const matches = STARTER_TASKS.some(
    ([title, group, days]) =>
      row.title === title &&
      row.group === group &&
      row.scheduleKind === 'weekly' &&
      row.days === [...days].sort().join('')
  );
  if (!matches) return false;
  let checked = false;
  store.forEachRow('checks', (checkId) => {
    if (store.getCell('checks', checkId, 'taskId') === id) checked = true;
  });
  return !checked;
}

/** The device's starter tasks that nobody has edited or checked off. */
export function untouchedStarterIds(store: MergeableStore): Set<string> {
  return new Set(taskIds(store).filter((id) => isUntouchedStarter(store, id)));
}

/**
 * Whether to ask before a first sign-in adds the device's tasks to the account. A device
 * with nothing but untouched starter tasks (or nothing at all) has nothing worth asking about.
 */
export function shouldAskAboutDeviceTasks(device: MergeableStore): boolean {
  return taskIds(device).some((id) => !isUntouchedStarter(device, id));
}

/** What the choice starts with: the person's own tasks ticked, untouched starters not. */
export function defaultDeviceSelection(device: MergeableStore): string[] {
  return taskIds(device).filter((id) => !isUntouchedStarter(device, id));
}

/**
 * First sign-in on a device: copies the chosen tasks, with their check-offs, into the
 * account's copy. They're written as new edits, so they can't lose to anything older the
 * account has, such as the same task removed after an earlier sign-in on this device.
 * Returns whether any untouched starter tasks were left out; if so, call seedIfEmpty after
 * the first sync, so a brand-new account doesn't start empty.
 */
export function addDeviceTasksToAccount(account: MergeableStore, device: MergeableStore, chosenIds: string[]): boolean {
  const chosen = new Set(chosenIds.filter((id) => device.hasRow('tasks', id)));
  account.transaction(() => {
    for (const id of chosen) account.setRow('tasks', id, device.getRow('tasks', id));
    device.forEachRow('checks', (id) => {
      const row = device.getRow('checks', id);
      if (chosen.has(String(row.taskId))) account.setRow('checks', id, row);
    });
  });
  return taskIds(device).some((id) => !chosen.has(id) && isUntouchedStarter(device, id));
}

/**
 * After a first sign-in: takes the tasks that went into the account off the device's own
 * list, so signing out later brings back only the ones left behind. Returns whether anything
 * other than untouched starters is left, i.e. whether the device's own list is worth keeping.
 */
export function removeAddedTasks(device: MergeableStore, addedIds: string[]): boolean {
  const added = new Set(addedIds);
  device.transaction(() => {
    for (const id of added) device.delRow('tasks', id);
    device.forEachRow('checks', (id) => {
      if (added.has(String(device.getCell('checks', id, 'taskId')))) device.delRow('checks', id);
    });
  });
  return shouldAskAboutDeviceTasks(device);
}
