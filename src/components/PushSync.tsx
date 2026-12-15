import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { onPushOpened, onPushTokenChanged, registerForPush } from '@/lib/push';
import { useStore } from '@/lib/store';

/**
 * While someone is signed in on a phone, keeps the server up to date with where to send their
 * push notifications (src/lib/push.native.ts), and opens the right screen when one is tapped.
 * Renders nothing.
 */
export function PushSync() {
  const { ready, account, refreshSharing } = useStore();
  const userId = account?.userId ?? null;
  const latest = useRef(refreshSharing);
  useEffect(() => {
    latest.current = refreshSharing;
  }, [refreshSharing]);

  // Register for each account that signs in. The OS asks for permission only the first time.
  useEffect(() => {
    if (!ready || !userId) return;
    registerForPush({ ask: true });
    return onPushTokenChanged(() => registerForPush({ ask: false }));
  }, [ready, userId]);

  useEffect(() => {
    if (!ready) return;
    return onPushOpened((kind) => {
      if (kind === 'share-invite') {
        latest.current().catch(() => {});
        router.push('/account');
      } else if (kind === 'shared-tasks') {
        router.push('/tasks');
      }
    });
  }, [ready]);

  return null;
}
