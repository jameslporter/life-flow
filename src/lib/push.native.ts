import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { getSessionCookie } from './authClient';
import { getServerUrl } from './serverUrl';

/**
 * Push notifications from the MindAll server (server/src/push.ts), sent through Expo's push
 * service. While someone is signed in, this phone gives the server its Expo push token, so the
 * server can tell them when something happens, like an invite to share tasks or a task the
 * person they share with gave them. Signing out takes the token back.
 *
 * Each kind of notification has its own Android channel, so people can turn kinds off in
 * Android's settings, and its own action when tapped (`onPushOpened`). To add a kind, add its
 * channel here and its message in server/src/notifications.ts.
 */

export const pushSupported = true;

/** Android notification channels, by the id the server sends (server/src/notifications.ts). */
const CHANNELS: { id: string; name: string; description: string }[] = [
  { id: 'sharing', name: 'Shared tasks', description: 'Invites to share tasks, and tasks shared with you or given to you' },
];

/** The kinds of push notification the server sends, from each notification's data.kind. */
export type PushKind = 'share-invite' | 'shared-tasks';
const KINDS: PushKind[] = ['share-invite', 'shared-tasks'];

const TOKEN_KEY = 'life-flow/push-token';

async function makeChannels() {
  if (Platform.OS !== 'android') return;
  for (const c of CHANNELS) {
    await Notifications.setNotificationChannelAsync(c.id, {
      name: c.name,
      description: c.description,
      importance: AndroidImportance.HIGH,
    });
  }
}

async function post(path: string, body: object) {
  const base = getServerUrl();
  const cookie = await getSessionCookie();
  if (!base || !cookie) return false;
  const res = await fetch(`${base}/api/push/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
    credentials: 'omit',
  });
  return res.ok;
}

/**
 * Gives the server this phone's push token for whoever is signed in. With `ask`, asks for
 * permission to show notifications if the person hasn't answered yet (the OS asks only once).
 * Never throws; answers whether the phone is registered.
 */
export async function registerForPush({ ask }: { ask: boolean }): Promise<boolean> {
  try {
    await makeChannels();
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && ask && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return false;
    // Fails on Android until the build has Firebase set up (google-services.json).
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!(await post('register', { token, platform: Platform.OS }))) return false;
    await AsyncStorage.setItem(TOKEN_KEY, token);
    return true;
  } catch (e) {
    console.warn('[life-flow] Registering for push failed', e);
    return false;
  }
}

/** Before signing out: the server stops sending this phone the account's notifications. */
export async function unregisterFromPush() {
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    if (!token) return;
    await post('unregister', { token }).catch(() => false);
    await AsyncStorage.removeItem(TOKEN_KEY);
  } catch (e) {
    console.warn('[life-flow] Unregistering from push failed', e);
  }
}

/** After the account is deleted (the server already forgot its phones). */
export async function forgetPushToken() {
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => {});
}

/** Calls `onChange` when the OS gives the app a new push token, so the server gets it. */
export function onPushTokenChanged(onChange: () => void): () => void {
  const sub = Notifications.addPushTokenListener(() => onChange());
  return () => sub.remove();
}

/**
 * Calls `onOpen` when the person taps one of the server's notifications, including the tap
 * that launched the app.
 */
export function onPushOpened(onOpen: (kind: PushKind, data: Record<string, unknown>) => void): () => void {
  const handle = (r: Notifications.NotificationResponse | null) => {
    if (r?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return false;
    const data = (r.notification.request.content.data ?? {}) as Record<string, unknown>;
    const kind = data.kind as PushKind;
    if (!KINDS.includes(kind)) return false;
    onOpen(kind, data);
    return true;
  };
  if (handle(Notifications.getLastNotificationResponse())) Notifications.clearLastNotificationResponse();
  const sub = Notifications.addNotificationResponseReceivedListener((r) => void handle(r));
  return () => sub.remove();
}
