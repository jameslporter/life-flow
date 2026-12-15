/**
 * Push notifications are for the iPhone and Android apps (push.native.ts). The web app gets
 * none, so these do nothing there.
 */

export const pushSupported = false;

export type PushKind = 'share-invite' | 'shared-tasks';

export async function registerForPush(_options: { ask: boolean }): Promise<boolean> {
  return false;
}

export async function unregisterFromPush() {}

export async function forgetPushToken() {}

export function onPushTokenChanged(_onChange: () => void): () => void {
  return () => {};
}

export function onPushOpened(_onOpen: (kind: PushKind, data: Record<string, unknown>) => void): () => void {
  return () => {};
}
