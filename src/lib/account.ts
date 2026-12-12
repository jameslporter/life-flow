import AsyncStorage from '@react-native-async-storage/async-storage';

/** Who is signed in on this device. The session itself is kept by Better Auth's client. */
export type Account = { userId: string; email: string };

const ACCOUNT_KEY = 'life-flow/account';
const mergeKey = (userId: string) => `life-flow/merged-from-device/${userId}`;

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
 * The ids of the tasks this device brought into the account on first sign-in, kept until
 * the first sync so duplicate starter tasks can be removed (see dropDuplicateStarters).
 */
export async function saveMergedTaskIds(userId: string, ids: string[]) {
  await AsyncStorage.setItem(mergeKey(userId), JSON.stringify(ids));
}

export async function takeMergedTaskIds(userId: string): Promise<string[]> {
  const raw = await AsyncStorage.getItem(mergeKey(userId)).catch(() => null);
  if (!raw) return [];
  await AsyncStorage.removeItem(mergeKey(userId));
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}
