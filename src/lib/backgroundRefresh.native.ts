import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';

import { glanceChanges, pushWidget, syncActivity } from './glance';
import { loadAccount } from './account';
import { applyDone, bySortKey, openDb, readCompletions, readTasks } from './data';
import { isForMe, sharedListKey } from './sharedLists';
import { loadSharing } from './sharing';

const TASK = 'life-flow-refresh';

// Runs every half hour or so while the app is in the background, so the widget
// and the Live Activity / pinned notification move on to the next part of the day.
TaskManager.defineTask(TASK, async () => {
  try {
    // While the app is open, GlanceSync keeps everything up to date.
    if (AppState.currentState === 'active') return BackgroundTask.BackgroundTaskResult.Success;
    // The signed-in account's copy, or the device's own. Syncing with the server waits
    // until the app is next opened.
    const account = await loadAccount();
    const me = account?.userId ?? null;
    const { store, persister } = await openDb(me);
    // Pick up anything saved since this runtime last read the database.
    await persister.load();
    // The list shared with another person, as this device last heard of it.
    const sharedId = me ? (await loadSharing(me))?.listId : null;
    const sharedDb = me && sharedId ? await openDb(me, sharedListKey(sharedId)) : null;
    if (sharedDb) await sharedDb.persister.load();

    const changes = await glanceChanges();
    if (changes.length > 0) {
      const toShared = sharedDb ? changes.filter((c) => sharedDb.store.hasRow('tasks', c.taskId)) : [];
      if (sharedDb && toShared.length > 0) {
        applyDone(sharedDb.store, toShared, me ?? 'local');
        await sharedDb.persister.save();
      }
      applyDone(store, changes.filter((c) => !toShared.includes(c)), me ?? 'local');
      await persister.save();
    }

    const tasks = readTasks(store);
    const completions = readCompletions(store);
    if (sharedDb) {
      tasks.push(...readTasks(sharedDb.store, sharedDb.listId).filter((t) => isForMe(t, me)));
      readCompletions(sharedDb.store, completions);
      tasks.sort(bySortKey);
    }
    await pushWidget(tasks, completions);
    await syncActivity(tasks, completions);
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (e) {
    console.warn('[life-flow] Background refresh failed', e);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundRefresh() {
  try {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(TASK)) return;
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 30 });
  } catch (e) {
    console.warn('[life-flow] Registering background refresh failed', e);
  }
}
