import AsyncStorage from '@react-native-async-storage/async-storage';

/** Who is signed in on this device. The session itself is kept by Better Auth's client. */
export type Account = { userId: string; email: string };

const ACCOUNT_KEY = 'life-flow/account';
const heldBackKey = (userId: string) => `life-flow/starters-held-back/${userId}`;

export async function loadAccount(): Promise<Account | null> {
  try {
    const raw = await AsyncStorage.getItem(ACCOUNT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.userId ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveAccount(account: Account | null) {
  if (account) await AsyncStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  else await AsyncStorage.removeItem(ACCOUNT_KEY);
}

/**
 * Set when this device held its untouched starter tasks back on first sign-in, and kept
 * until the first sync, which adds them only if the account turns out to have no tasks
 * (see seedIfEmpty).
 */
export async function saveStartersHeldBack(userId: string) {
  await AsyncStorage.setItem(heldBackKey(userId), '1');
}

export async function takeStartersHeldBack(userId: string): Promise<boolean> {
  const raw = await AsyncStorage.getItem(heldBackKey(userId)).catch(() => null);
  if (!raw) return false;
  await AsyncStorage.removeItem(heldBackKey(userId)).catch(() => {});
  return true;
}
