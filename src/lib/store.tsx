import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  type Account,
  loadAccount,
  loadPendingSignIn,
  saveAccount,
  savePendingSignIn,
  saveStartersHeldBack,
  takeStartersHeldBack,
} from './account';
import { onOtherTabAccountChange, tellOtherTabs } from './accountChannel';
import { getAuthClient } from './authClient';
import * as data from './data';
import type { Completions, Db, DoneChange, Scope, TaskInput } from './data';
import * as firstSignIn from './firstSignIn';
import { DEFAULT_SETTINGS, loadSettings, markLegacyImported, saveSettings, Settings } from './persist';
import { startServerSync, type SyncStatus } from './serverSync';
import { syncAvailable } from './serverUrl';
import * as shared from './sharedLists';
import { type Who } from './sharedLists';
import { forgetPushToken, unregisterFromPush } from './push';
import { loadSharing, type Person, saveSharing, SharingError, sharingApi, type SharingStatus } from './sharing';
import { signInWithCode } from './signInCode';
import { type LinkResult, verifySignInLink } from './verifyLink';
import { GROUPS, type Group, type Task } from './types';

export type { Account } from './account';
export type { Settings } from './persist';
export type { SyncStatus } from './serverSync';
export type { Who } from './sharedLists';
export type { Person, SharingStatus } from './sharing';
export { SharingError } from './sharing';

/** A task to add or save, with who does it when the person shares tasks with someone. */
export type TaskForm = TaskInput & { who?: Who };

/** Why a sign-in or account action failed, in words for the person. */
export class AccountError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

type Store = {
  ready: boolean;
  /** Saved data couldn't be opened. */
  openFailed: boolean;
  /** The tasks that are the person's to do: Today, the widgets and reminders show these. */
  tasks: Task[];
  /** Every task, including the ones assigned to the person they share with (All tasks). */
  allTasks: Task[];
  completions: Completions;
  settings: Settings;
  updateSettings: (input: Partial<Settings>) => void;
  addTask: (input: TaskForm) => void;
  updateTask: (id: string, input: Partial<TaskForm>) => void;
  deleteTask: (id: string) => void;
  /** Move a task to another spot within its group (indexes count that group's tasks in allTasks). */
  moveTask: (group: Group, from: number, to: number) => void;
  toggleDone: (taskId: string, day: string) => void;
  /** Set several completions at once, e.g. check-offs made from the widget. */
  setDone: (changes: DoneChange[]) => void;
  /** Re-read saved data, e.g. after a background refresh changed it. */
  reload: () => Promise<void>;
  isDone: (taskId: string, day: string) => boolean;
  /** For a done task: the user id of whoever checked it off, or null. */
  checkedBy: (taskId: string, day: string) => string | null;
  /** Who does a task, from this person's point of view. */
  whoDoes: (task: Task) => Who;

  /**
   * Who the person shares tasks with and their invites, as the server last said, or null
   * when signed out or not known yet.
   */
  sharing: SharingStatus | null;
  /** The person they share tasks with, or null. */
  partner: Person | null;
  /** Whether the server offers sharing (an older server doesn't). */
  sharingAvailable: boolean;
  /** Asks the server again, e.g. when Account and sync opens. */
  refreshSharing: () => Promise<void>;
  inviteToShare: (email: string) => Promise<void>;
  cancelInvite: () => Promise<void>;
  acceptInvite: (id: string) => Promise<void>;
  declineInvite: (id: string) => Promise<void>;
  /** Ends sharing for both people. Each keeps the shared tasks that were theirs or both people's. */
  stopSharing: () => Promise<void>;

  /** Whether this build has a sync server to sign in to. */
  syncAvailable: boolean;
  /** Who is signed in on this device, or null. */
  account: Account | null;
  syncStatus: SyncStatus;
  /** Emails a sign-in link. */
  requestSignInLink: (email: string) => Promise<void>;
  /**
   * Finishes signing in with the token from an emailed link. On a device's first sign-in
   * with tasks of its own, this stops at pendingSignIn until finishFirstSignIn is called.
   */
  finishSignIn: (token: string) => Promise<Account>;
  /** The same, with the code from the sign-in email, for when its link opened in a browser. */
  finishSignInWithCode: (email: string, code: string) => Promise<Account>;
  /**
   * A first sign-in waiting for the person to choose which of the device's tasks go into the
   * account (the auth/choose-tasks screen). The device keeps its own list until then.
   */
  pendingSignIn: { email: string; tasks: DeviceTask[] } | null;
  /** Finishes a pending first sign-in, adding the chosen tasks to the account. */
  finishFirstSignIn: (taskIds: string[]) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
};

/** A task on a device that's signing in for the first time, as the choose-tasks screen lists it. */
export type DeviceTask = {
  task: Task;
  /** A starter task nobody has edited or checked off. These start unticked. */
  starter: boolean;
};

const StoreContext = createContext<Store | null>(null);

type Snapshot = { tasks: Task[]; completions: Completions; checkedBy: Record<string, string> };

const EMPTY: Snapshot = { tasks: [], completions: {}, checkedBy: {} };

/** Every task in the Personal list and, while sharing, the shared list, in one order. */
function snapshot(db: Db, sharedDb: Db | null): Snapshot {
  const tasks = data.readTasks(db.store);
  const completions = data.readCompletions(db.store);
  const checkedBy = data.readCheckedBy(db.store);
  if (sharedDb) {
    // A task is in one list at a time, but for a moment it can be in both (as it's kept on
    // stop sharing, or moved between lists): show it once, from the personal list.
    const ids = new Set(tasks.map((task) => task.id));
    tasks.push(...data.readTasks(sharedDb.store, sharedDb.listId).filter((task) => !ids.has(task.id)));
    data.readCompletions(sharedDb.store, completions);
    data.readCheckedBy(sharedDb.store, checkedBy);
    tasks.sort(data.bySortKey);
  }
  return { tasks, completions, checkedBy };
}

type AuthError = { code?: string; message?: string; status?: number } | null | undefined;

function errorMessage(error: AuthError, fallback: string) {
  switch (error?.code) {
    case 'INVALID_TOKEN':
      return 'This sign-in link has expired or was already used. Ask for a new one.';
    case 'INVALID_OTP':
      return 'That code isn’t right, or it was already used. Check it and try again.';
    case 'OTP_EXPIRED':
      return 'That code has expired. Ask for a new email.';
    case 'TOO_MANY_ATTEMPTS':
      return 'Too many wrong codes. Ask for a new email.';
    case 'SESSION_EXPIRED':
      return 'For your safety, deleting your account needs a sign-in from the last day.';
  }
  if (error?.status === 429) return 'Too many tries. Wait a minute and try again.';
  return fallback;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  // undefined until the saved account has been read.
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  // A first sign-in waiting on the choice of tasks (see pendingSignIn).
  const [pending, setPending] = useState<Account | null>(null);
  const [db, setDb] = useState<Db | null>(null);
  // The list shared with another person, while signed in and sharing.
  const [sharedDb, setSharedDb] = useState<Db | null>(null);
  // Whose sharing status this is, so a status never outlives a switch of account.
  const [sharingState, setSharingState] = useState<{ userId: string; status: SharingStatus } | null>(null);
  const [sharingAvailable, setSharingAvailable] = useState(true);
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [savedSettings, setSavedSettings] = useState<Partial<Settings> | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('off');
  const canSync = syncAvailable();

  const scope: Scope | undefined = account === undefined ? undefined : (account?.userId ?? null);

  useEffect(() => {
    Promise.all([loadAccount(), loadSettings(), loadPendingSignIn()]).then(([a, s, p]) => {
      setPending(a ? null : p);
      setAccount(a);
      setSavedSettings(s);
    });
    // Web: another tab signed in or out, so reload to open the same copy it did.
    return onOtherTabAccountChange(() => location.reload());
  }, []);

  // Open the signed-in account's copy, or the device's own when signed out.
  useEffect(() => {
    if (scope === undefined) return;
    let cancelled = false;
    data
      .openDb(scope)
      .then((opened) => {
        if (cancelled) return;
        setOpenFailed(false);
        setDb(opened);
      })
      .catch((e) => {
        console.warn('[life-flow] Opening data failed', e);
        if (!cancelled) setOpenFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  // Re-read the tasks whenever either list changes.
  useEffect(() => {
    if (!db) return;
    const update = () => setSnap(snapshot(db, sharedDb));
    const stores = [db.store, ...(sharedDb ? [sharedDb.store] : [])];
    const ids = stores.map((store) => store.addDidFinishTransactionListener(update));
    update();
    return () => stores.forEach((store, i) => store.delListener(ids[i]));
  }, [db, sharedDb]);

  // The open copy, for the account actions below (which run outside render).
  const dbRef = useRef(db);
  useEffect(() => {
    dbRef.current = db;
  }, [db]);
  const sharedDbRef = useRef<Db | null>(null);
  const accountRef = useRef(account);
  useEffect(() => {
    accountRef.current = account;
  }, [account]);

  /** Closes the shared list and deletes this device's copy of it (the server keeps it while sharing lasts). */
  const dropSharedList = useCallback(async () => {
    const current = sharedDbRef.current;
    sharedDbRef.current = null;
    setSharedDb(null);
    if (current) await data.closeDb(current, { deleteSaved: true });
  }, []);

  /** Deletes the account's copy from this device (it stays on the server) and goes back to the signed-out copy. */
  const leaveAccount = useCallback(async () => {
    const current = dbRef.current;
    const userId = accountRef.current?.userId;
    setSyncStatus('off');
    setDb(null);
    await dropSharedList();
    setSharingState(null);
    if (userId) await saveSharing(userId, null).catch(() => {});
    if (current && current.scope !== null) await data.closeDb(current, { deleteSaved: true });
    await saveAccount(null);
    setAccount(null);
    tellOtherTabs();
  }, [dropSharedList]);

  /** Takes in a sharing status from the server, if it's still for whoever is signed in. */
  const applySharing = useCallback((userId: string, status: SharingStatus) => {
    if (accountRef.current?.userId !== userId) return;
    setSharingAvailable(true);
    setSharingState({ userId, status });
    saveSharing(userId, status).catch(() => {});
  }, []);

  const refreshSharing = useCallback<Store['refreshSharing']>(async () => {
    const userId = accountRef.current?.userId;
    if (!userId || !canSync) return;
    try {
      applySharing(userId, await sharingApi.status());
    } catch (e) {
      // Offline or signed out: keep what the device last heard.
      if (e instanceof SharingError && e.code === 'NOT_AVAILABLE') setSharingAvailable(false);
    }
  }, [canSync, applySharing]);

  // Signed in: start from what the device last heard about sharing, then ask the server,
  // and again whenever the app comes back to the foreground.
  useEffect(() => {
    const userId = account?.userId;
    if (!userId || !canSync) return;
    let cancelled = false;
    loadSharing(userId).then((cached) => {
      if (cancelled) return;
      if (cached) setSharingState((cur) => (cur?.userId === userId ? cur : { userId, status: cached }));
      refreshSharing();
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshSharing();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [account?.userId, canSync, refreshSharing]);

  const sharing = sharingState && sharingState.userId === account?.userId ? sharingState.status : null;
  const sharedId = sharing?.listId ?? null;

  // Open the shared list while sharing. When sharing ends (on this device, the other
  // person's, or theirs being deleted), keep the tasks that were this person's or both
  // people's in their Personal list, then delete this device's copy of the shared list.
  const sharedOps = useRef(Promise.resolve());
  useEffect(() => {
    if (!db || db.scope === null || !sharing) return;
    const me = db.scope;
    const target = sharedId ? shared.sharedListKey(sharedId) : null;
    sharedOps.current = sharedOps.current
      .then(async () => {
        if (dbRef.current !== db) return;
        const current = sharedDbRef.current;
        if (current?.listId === target && current?.scope === me) return;
        if (current) {
          if (current.scope === me) {
            shared.keepMySharedTasks(current.store, db.store, me);
            await db.persister.save();
          }
          await dropSharedList();
        }
        if (!target) return;
        const opened = await data.openDb(me, target);
        if (dbRef.current !== db) return void (await data.closeDb(opened));
        sharedDbRef.current = opened;
        setSharedDb(opened);
      })
      .catch((e) => console.warn('[life-flow] Opening the shared list failed', e));
  }, [db, sharing, sharedId, dropSharedList]);

  // Keep the account's copy in step with the server while the app is open.
  useEffect(() => {
    if (!db || !account || db.scope !== account.userId || !canSync) return;
    const userId = account.userId;
    return startServerSync({
      store: db.store,
      path: `${userId}/${data.PERSONAL_LIST}`,
      onStatus: (status) => {
        setSyncStatus(status);
        // Deleted from another device: nothing is left to sync, so this one signs out too.
        if (status === 'deleted') {
          forgetPushToken();
          getAuthClient().signOut().catch(() => {});
          leaveAccount();
        }
      },
      onFirstSync: async () => {
        if (await takeStartersHeldBack(userId)) data.seedIfEmpty(db.store);
      },
      checkSession: async () => {
        const { data: session } = await getAuthClient().getSession();
        return !!session;
      },
    });
  }, [db, account, canSync, leaveAccount]);

  // Keep the shared list in step with the server, and so with the other person.
  useEffect(() => {
    if (!sharedDb || !sharedId || !account || sharedDb.scope !== account.userId || !canSync) return;
    return startServerSync({
      store: sharedDb.store,
      path: `shared/${sharedId}`,
      // The personal list's status is the one Account and sync shows.
      onStatus: () => {},
      onShareEnded: () => void refreshSharing(),
      checkSession: async () => {
        // Refused: perhaps sharing ended while this device was away. Asking again closes the
        // shared list if so; otherwise keep trying.
        await refreshSharing();
        return true;
      },
    });
  }, [sharedDb, sharedId, account, canSync, refreshSharing]);

  useEffect(() => {
    if (savedSettings) saveSettings(savedSettings).catch(() => {});
  }, [savedSettings]);

  const ready = db !== null && savedSettings !== null;
  const by = db?.scope ?? 'local';
  const me = db?.scope ?? null;
  const partner = sharedDb ? (sharing?.partner ?? null) : null;

  /** The open list that holds a task. */
  const dbFor = useCallback(
    (taskId: string) => (sharedDb?.store.hasRow('tasks', taskId) ? sharedDb : db),
    [db, sharedDb]
  );
  /** The last sort key in a group across both lists, so a task added to either lands at the end. */
  const lastKey = useCallback(
    (group: Group, except?: string) => snap.tasks.filter((t) => t.group === group && t.id !== except).at(-1)?.sortKey ?? null,
    [snap.tasks]
  );

  const addTask = useCallback<Store['addTask']>(
    ({ who = 'me', ...input }) => {
      if (!db) return;
      const after = lastKey(input.group);
      if (who !== 'me' && sharedDb && me && partner) {
        data.addTask(sharedDb.store, input, Date.now(), { assignee: shared.assigneeFor(who, me, partner.id), after });
      } else {
        data.addTask(db.store, input, Date.now(), { after });
      }
    },
    [db, sharedDb, me, partner, lastKey]
  );
  const updateTask = useCallback<Store['updateTask']>(
    (id, { who, ...input }) => {
      let target = dbFor(id);
      if (!db || !target) return;
      let assignee: string | undefined;
      if (who && sharedDb && me && partner) {
        assignee = shared.assigneeFor(who, me, partner.id);
        // A Personal task given to both, or to the other person, moves into the shared list.
        // A shared task stays shared even when it becomes this person's.
        if (target === db && who !== 'me') {
          shared.moveTaskBetweenLists(db.store, sharedDb.store, id, { assignee });
          target = sharedDb;
        } else if (target === db) {
          assignee = undefined;
        }
      }
      const after = input.group ? lastKey(input.group, id) : undefined;
      data.updateTask(target.store, id, input, { assignee, after });
    },
    [db, sharedDb, me, partner, dbFor, lastKey]
  );
  const deleteTask = useCallback<Store['deleteTask']>((id) => {
    const target = dbFor(id);
    if (target) data.deleteTask(target.store, id);
  }, [dbFor]);
  const moveTask = useCallback<Store['moveTask']>(
    (group, from, to) => {
      const items = snap.tasks
        .filter((t) => t.group === group)
        .flatMap((t) => {
          const target = dbFor(t.id);
          return target ? [{ id: t.id, sortKey: t.sortKey, store: target.store }] : [];
        });
      shared.moveInMixedGroup(items, from, to);
    },
    [snap.tasks, dbFor]
  );
  const setDone = useCallback<Store['setDone']>(
    (changes) => {
      if (!db) return;
      const toShared = sharedDb ? changes.filter((c) => sharedDb.store.hasRow('tasks', c.taskId)) : [];
      if (sharedDb && toShared.length > 0) data.applyDone(sharedDb.store, toShared, by);
      data.applyDone(db.store, changes.filter((c) => !toShared.includes(c)), by);
    },
    [db, sharedDb, by]
  );
  const toggleDone = useCallback<Store['toggleDone']>(
    (taskId, day) => {
      const target = dbFor(taskId);
      if (!target) return;
      const done = target.store.getCell('checks', data.checkId(taskId, day), 'state') === 'done';
      data.applyDone(target.store, [{ taskId, day, done: !done }], by);
    },
    [dbFor, by]
  );

  const reload = useCallback<Store['reload']>(async () => {
    if (!db) return;
    await db.persister.load();
    if (sharedDb) await sharedDb.persister.load();
    setSnap(snapshot(db, sharedDb));
  }, [db, sharedDb]);

  const updateSettings = useCallback<Store['updateSettings']>((input) => {
    setSavedSettings((s) => ({ ...s, ...input }));
  }, []);

  /** Switches this device to the account's copy, adding the chosen tasks if it was signed out. */
  const enterAccount = useCallback(async (next: Account, taskIds: string[]) => {
    const current = dbRef.current;
    setSyncStatus('off');
    setDb(null);
    // Another account's shared list doesn't stay on this device either.
    await dropSharedList();
    const target = await data.openDb(next.userId);
    if (current && current.scope === null) {
      // First sign-in on this device: copy the chosen tasks into the account. Syncing then
      // merges them with what the account already has. Untouched starter tasks that were
      // left out come back only if the account turns out to be brand new and empty.
      const heldBack = firstSignIn.addDeviceTasksToAccount(target.store, current.store, taskIds);
      await target.persister.save();
      if (heldBack) await saveStartersHeldBack(next.userId);
      await markLegacyImported();
      // Tasks left behind stay on the device's own list and come back if it signs out.
      // With nothing of the person's left, the signed-out copy goes, as it isn't needed.
      const keep = firstSignIn.removeAddedTasks(current.store, taskIds);
      if (keep) await current.persister.save();
      await data.closeDb(current, { deleteSaved: !keep });
    } else if (current) {
      // Switching accounts: the other account's tasks stay on the server, not on this device.
      await data.closeDb(current, { deleteSaved: true });
    }
    await saveAccount(next);
    await savePendingSignIn(null);
    setPending(null);
    setAccount(next);
    tellOtherTabs();
  }, [dropSharedList]);

  const requestSignInLink = useCallback<Store['requestSignInLink']>(async (email) => {
    const { error } = await getAuthClient().signIn.magicLink({ email: email.trim() });
    if (error) throw new AccountError(errorMessage(error, 'The sign-in email couldn’t be sent. Try again.'), error.code);
  }, []);

  /** Moves this device into the account that just signed in, the same for a link or a code. */
  const enterSignedIn = useCallback(async (result: LinkResult) => {
    if ('error' in result) {
      const { error } = result;
      throw new AccountError(errorMessage(error, 'Signing in didn’t work. Ask for a new link.'), error.code);
    }
    const { user } = result;
    const next: Account = { userId: user.id, email: user.email };
    const current = dbRef.current;
    if (current?.scope === next.userId) {
      await saveAccount(next);
      setAccount(next);
      return next;
    }
    if (current?.scope === null && firstSignIn.shouldAskAboutDeviceTasks(current.store)) {
      // First sign-in on a device with tasks of its own: ask which go into the account first
      // (auth/choose-tasks). The device stays on its own list until then.
      await savePendingSignIn(next);
      setPending(next);
      return next;
    }
    await enterAccount(next, []);
    return next;
  }, [enterAccount]);

  const finishSignIn = useCallback<Store['finishSignIn']>(
    async (token) => enterSignedIn(await verifySignInLink(getAuthClient(), token)),
    [enterSignedIn]
  );

  const finishSignInWithCode = useCallback<Store['finishSignInWithCode']>(
    async (email, code) => enterSignedIn(await signInWithCode(getAuthClient(), email, code)),
    [enterSignedIn]
  );

  const finishFirstSignIn = useCallback<Store['finishFirstSignIn']>(
    async (taskIds) => {
      if (pending) await enterAccount(pending, taskIds);
    },
    [pending, enterAccount]
  );

  const signOut = useCallback<Store['signOut']>(async () => {
    // While the session still works, so the server lets this phone's token go.
    await unregisterFromPush();
    await getAuthClient().signOut().catch(() => {});
    await leaveAccount();
  }, [leaveAccount]);

  const deleteAccount = useCallback<Store['deleteAccount']>(async () => {
    const { error } = await getAuthClient().deleteUser();
    if (error) throw new AccountError(errorMessage(error, 'Your account couldn’t be deleted. Try again.'), error.code);
    await forgetPushToken();
    await getAuthClient().signOut().catch(() => {});
    await leaveAccount();
  }, [leaveAccount]);

  /** Runs a change to sharing on the server and takes in the status it answers with. */
  const changeSharing = useCallback(async (request: () => Promise<SharingStatus>) => {
    const userId = accountRef.current?.userId;
    if (!userId) return;
    applySharing(userId, await request());
  }, [applySharing]);

  const inviteToShare = useCallback<Store['inviteToShare']>((email) => changeSharing(() => sharingApi.invite(email)), [changeSharing]);
  const cancelInvite = useCallback<Store['cancelInvite']>(() => changeSharing(sharingApi.cancel), [changeSharing]);
  const acceptInvite = useCallback<Store['acceptInvite']>((id) => changeSharing(() => sharingApi.accept(id)), [changeSharing]);
  const declineInvite = useCallback<Store['declineInvite']>((id) => changeSharing(() => sharingApi.decline(id)), [changeSharing]);
  const stopSharing = useCallback<Store['stopSharing']>(() => changeSharing(sharingApi.stop), [changeSharing]);

  const pendingSignIn = useMemo<Store['pendingSignIn']>(
    () => {
      if (!pending || db?.scope !== null) return null;
      const starters = firstSignIn.untouchedStarterIds(db.store);
      const tasks = GROUPS.flatMap((g) =>
        snap.tasks.filter((t) => t.group === g.key).map((task) => ({ task, starter: starters.has(task.id) }))
      );
      return { email: pending.email, tasks };
    },
    [pending, db, snap]
  );

  const settings = useMemo<Settings>(() => ({ ...DEFAULT_SETTINGS, ...savedSettings }), [savedSettings]);

  const isDone = useCallback<Store['isDone']>(
    (taskId, day) => (snap.completions[day] ?? []).includes(taskId),
    [snap.completions]
  );
  const checkedBy = useCallback<Store['checkedBy']>(
    (taskId, day) => snap.checkedBy[data.checkId(taskId, day)] ?? null,
    [snap.checkedBy]
  );
  const whoDoes = useCallback<Store['whoDoes']>((task) => shared.whoDoes(task, me), [me]);
  // Tasks assigned to the other person stay off this person's Today, widgets and reminders.
  const myTasks = useMemo(() => snap.tasks.filter((t) => shared.isForMe(t, me)), [snap.tasks, me]);
  const myCompletions = useMemo(() => {
    if (myTasks.length === snap.tasks.length) return snap.completions;
    const mine = new Set(myTasks.map((t) => t.id));
    return Object.fromEntries(
      Object.entries(snap.completions).map(([day, ids]) => [day, ids.filter((id) => mine.has(id))])
    );
  }, [myTasks, snap]);

  const value = useMemo<Store>(
    () => ({
      ready,
      openFailed,
      tasks: myTasks,
      allTasks: snap.tasks,
      completions: myCompletions,
      settings,
      updateSettings,
      addTask,
      updateTask,
      deleteTask,
      moveTask,
      toggleDone,
      setDone,
      reload,
      isDone,
      checkedBy,
      whoDoes,
      sharing,
      partner,
      sharingAvailable: canSync && sharingAvailable,
      refreshSharing,
      inviteToShare,
      cancelInvite,
      acceptInvite,
      declineInvite,
      stopSharing,
      syncAvailable: canSync,
      account: account ?? null,
      syncStatus,
      requestSignInLink,
      finishSignIn,
      finishSignInWithCode,
      pendingSignIn,
      finishFirstSignIn,
      signOut,
      deleteAccount,
    }),
    [
      ready,
      openFailed,
      snap,
      myTasks,
      myCompletions,
      settings,
      updateSettings,
      addTask,
      updateTask,
      deleteTask,
      moveTask,
      toggleDone,
      setDone,
      reload,
      isDone,
      checkedBy,
      whoDoes,
      sharing,
      partner,
      sharingAvailable,
      refreshSharing,
      inviteToShare,
      cancelInvite,
      acceptInvite,
      declineInvite,
      stopSharing,
      canSync,
      account,
      syncStatus,
      requestSignInLink,
      finishSignIn,
      finishSignInWithCode,
      pendingSignIn,
      finishFirstSignIn,
      signOut,
      deleteAccount,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
