import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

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
import { signInWithCode } from './signInCode';
import { type LinkResult, verifySignInLink } from './verifyLink';
import { GROUPS, type Group, type Task } from './types';

export type { Account } from './account';
export type { Settings } from './persist';
export type { SyncStatus } from './serverSync';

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
  tasks: Task[];
  completions: Completions;
  settings: Settings;
  updateSettings: (input: Partial<Settings>) => void;
  addTask: (input: TaskInput) => void;
  updateTask: (id: string, input: Partial<TaskInput>) => void;
  deleteTask: (id: string) => void;
  /** Move a task to another spot within its group (indexes count only that group's tasks). */
  moveTask: (group: Group, from: number, to: number) => void;
  toggleDone: (taskId: string, day: string) => void;
  /** Set several completions at once, e.g. check-offs made from the widget. */
  setDone: (changes: DoneChange[]) => void;
  /** Re-read saved data, e.g. after a background refresh changed it. */
  reload: () => Promise<void>;
  isDone: (taskId: string, day: string) => boolean;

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

type Snapshot = { tasks: Task[]; completions: Completions };

function snapshot(db: Db): Snapshot {
  return { tasks: data.readTasks(db.store), completions: data.readCompletions(db.store) };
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
  const [snap, setSnap] = useState<Snapshot>({ tasks: [], completions: {} });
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
    let removeListener: (() => void) | undefined;
    data
      .openDb(scope)
      .then((opened) => {
        if (cancelled) return;
        const listenerId = opened.store.addDidFinishTransactionListener(() => setSnap(snapshot(opened)));
        removeListener = () => opened.store.delListener(listenerId);
        setSnap(snapshot(opened));
        setOpenFailed(false);
        setDb(opened);
      })
      .catch((e) => {
        console.warn('[life-flow] Opening data failed', e);
        if (!cancelled) setOpenFailed(true);
      });
    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, [scope]);

  // The open copy, for the account actions below (which run outside render).
  const dbRef = useRef(db);
  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  /** Deletes the account's copy from this device (it stays on the server) and goes back to the signed-out copy. */
  const leaveAccount = useCallback(async () => {
    const current = dbRef.current;
    setSyncStatus('off');
    setDb(null);
    if (current && current.scope !== null) await data.closeDb(current, { deleteSaved: true });
    await saveAccount(null);
    setAccount(null);
    tellOtherTabs();
  }, []);

  // Keep the account's copy in step with the server while the app is open.
  useEffect(() => {
    if (!db || !account || db.scope !== account.userId || !canSync) return;
    const userId = account.userId;
    return startServerSync({
      store: db.store,
      userId,
      listId: data.PERSONAL_LIST,
      onStatus: (status) => {
        setSyncStatus(status);
        // Deleted from another device: nothing is left to sync, so this one signs out too.
        if (status === 'deleted') {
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

  useEffect(() => {
    if (savedSettings) saveSettings(savedSettings).catch(() => {});
  }, [savedSettings]);

  const ready = db !== null && savedSettings !== null;
  const by = db?.scope ?? 'local';

  const addTask = useCallback<Store['addTask']>((input) => db && void data.addTask(db.store, input), [db]);
  const updateTask = useCallback<Store['updateTask']>((id, input) => db && data.updateTask(db.store, id, input), [db]);
  const deleteTask = useCallback<Store['deleteTask']>((id) => db && data.deleteTask(db.store, id), [db]);
  const moveTask = useCallback<Store['moveTask']>(
    (group, from, to) => db && data.moveTask(db.store, group, from, to),
    [db]
  );
  const setDone = useCallback<Store['setDone']>((changes) => db && data.applyDone(db.store, changes, by), [db, by]);
  const toggleDone = useCallback<Store['toggleDone']>(
    (taskId, day) => {
      if (!db) return;
      const done = db.store.getCell('checks', data.checkId(taskId, day), 'state') === 'done';
      data.applyDone(db.store, [{ taskId, day, done: !done }], by);
    },
    [db, by]
  );

  const reload = useCallback<Store['reload']>(async () => {
    if (!db) return;
    await db.persister.load();
    setSnap(snapshot(db));
  }, [db]);

  const updateSettings = useCallback<Store['updateSettings']>((input) => {
    setSavedSettings((s) => ({ ...s, ...input }));
  }, []);

  /** Switches this device to the account's copy, adding the chosen tasks if it was signed out. */
  const enterAccount = useCallback(async (next: Account, taskIds: string[]) => {
    const current = dbRef.current;
    setSyncStatus('off');
    setDb(null);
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
  }, []);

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
    await getAuthClient().signOut().catch(() => {});
    await leaveAccount();
  }, [leaveAccount]);

  const deleteAccount = useCallback<Store['deleteAccount']>(async () => {
    const { error } = await getAuthClient().deleteUser();
    if (error) throw new AccountError(errorMessage(error, 'Your account couldn’t be deleted. Try again.'), error.code);
    await getAuthClient().signOut().catch(() => {});
    await leaveAccount();
  }, [leaveAccount]);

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

  const value = useMemo<Store>(
    () => ({
      ready,
      openFailed,
      tasks: snap.tasks,
      completions: snap.completions,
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
