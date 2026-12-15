import type { MergeableStore } from 'tinybase/mergeable-store';

import type { PushMessage } from './push.ts';
import type { Person } from './sharing.ts';

/**
 * What MindAll sends push notifications about, and what they say. Each kind has a `kind`
 * the app reads when a notification is tapped (src/lib/push.ts), and an Android channel the
 * app makes so people can turn each kind off in Android's settings.
 *
 * To add a kind: add a builder to `messages`, a channel and a tap action for it in the app,
 * and call `notify(userId, messages.<kind>(...))` where it happens on the server.
 */

/** Android notification channels, by id. The app makes the same ones. */
export const CHANNELS = { sharing: 'sharing' } as const;

const MAX_TITLE = 100;

const nameOf = (p: Pick<Person, 'name' | 'email'>) => p.name.trim() || p.email.split('@')[0];
const clip = (text: string) => (text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text);

/** A task that has become someone's to do: given to them alone, or shared by both. */
export type TaskForYou = { id: string; title: string; alone: boolean };

export const messages = {
  /** Someone invited the person to share tasks. */
  shareInvite: (from: Person): PushMessage => ({
    title: `${nameOf(from)} wants to share tasks`,
    body: 'Open MindAll to accept or turn down the invite.',
    data: { kind: 'share-invite' },
    channelId: CHANNELS.sharing,
  }),

  /** The person they share with gave them tasks, or shared tasks for both of them to do. */
  tasksForYou: (from: Person, tasks: TaskForYou[]): PushMessage => {
    const name = nameOf(from);
    const titles = tasks.map((t) => clip(t.title.trim() || 'Untitled task'));
    const verb = tasks.every((t) => t.alone) ? 'gave you' : 'shared';
    const title =
      tasks.length === 1
        ? tasks[0].alone
          ? `${name} gave you a task`
          : `${name} shared a task with you`
        : verb === 'gave you'
          ? `${name} gave you ${tasks.length} tasks`
          : `${name} shared ${tasks.length} tasks with you`;
    const body = tasks.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')} and ${tasks.length - 3} more`;
    return {
      title,
      body,
      data: { kind: 'shared-tasks', ...(tasks.length === 1 ? { taskId: tasks[0].id } : {}) },
      channelId: CHANNELS.sharing,
    };
  },
};

type Notify = (userId: string, message: PushMessage) => Promise<unknown>;

type Lookups = {
  person: (userId: string) => Person | null;
  /** The other person on a shared list, or null. */
  partnerOn: (listId: string, userId: string) => string | null;
};

/** Re-sending an invite to the same address within this long doesn't notify again. */
const INVITE_QUIET_MS = 60 * 60 * 1000;
/** Changes are gathered this long, so a batch (or a new task's cells) makes one notification. */
const GATHER_MS = 1500;

export function createNotifications({
  notify,
  person,
  partnerOn,
  gatherMs = GATHER_MS,
  now = Date.now,
}: Lookups & { notify: Notify; gatherMs?: number; now?: () => number }) {
  const invitesSent = new Map<string, number>();

  /** After someone invites an address: tells its account, if it has one. */
  function shareInvite(fromUserId: string, toUserId: string | null) {
    if (!toUserId) return;
    const key = `${fromUserId}>${toUserId}`;
    const last = invitesSent.get(key);
    if (last !== undefined && now() - last < INVITE_QUIET_MS) return;
    invitesSent.set(key, now());
    const from = person(fromUserId);
    if (from) void notify(toUserId, messages.shareInvite(from));
  }

  /**
   * Shared-list task changes, gathered per list and per person writing. `before` is who the
   * task was for before the first change of the batch: null for a task the server didn't have.
   */
  type Pending = { store: MergeableStore; before: Map<string, string | null>; timer: ReturnType<typeof setTimeout> };
  const pending = new Map<string, Pending>();

  /**
   * Called (from sync.ts) before a person's change to a task in a shared list is merged, with
   * the list's store as it is now. After a moment, the merged changes are checked for tasks that
   * have become the other person's to do, and those are sent as one notification.
   */
  function sharedTaskWrite(listId: string, actorId: string, rowId: string, store: MergeableStore) {
    const key = `${listId}|${actorId}`;
    let batch = pending.get(key);
    if (!batch) {
      const timer = setTimeout(() => flush(key, listId, actorId), gatherMs);
      timer.unref?.();
      batch = { store, before: new Map(), timer };
      pending.set(key, batch);
    }
    if (!batch.before.has(rowId)) {
      batch.before.set(rowId, store.hasRow('tasks', rowId) ? String(store.getCell('tasks', rowId, 'assignee') ?? '') : null);
    }
  }

  function flush(key: string, listId: string, actorId: string) {
    const batch = pending.get(key);
    pending.delete(key);
    if (!batch) return;
    const partnerId = partnerOn(listId, actorId);
    if (!partnerId) return;
    const forPartner = (assignee: string | null) => assignee === '' || assignee === partnerId;
    const tasks: TaskForYou[] = [];
    for (const [rowId, before] of batch.before) {
      if (!batch.store.hasRow('tasks', rowId)) continue;
      const after = String(batch.store.getCell('tasks', rowId, 'assignee') ?? '');
      // Only a task that has just become theirs to do: new to them, or moved over from the writer.
      if (!forPartner(after) || forPartner(before)) continue;
      tasks.push({ id: rowId, title: String(batch.store.getCell('tasks', rowId, 'title') ?? ''), alone: after === partnerId });
    }
    const from = person(actorId);
    if (tasks.length > 0 && from) void notify(partnerId, messages.tasksForYou(from, tasks));
  }

  function close() {
    for (const { timer } of pending.values()) clearTimeout(timer);
    pending.clear();
  }

  return { shareInvite, sharedTaskWrite, close };
}

export type Notifications = ReturnType<typeof createNotifications>;
