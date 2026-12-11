import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { AccountError, useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';

/**
 * Where an emailed sign-in link lands: https://<life flow address>/auth/verify?token=...
 * On a phone with the app installed, iOS and Android open it here in the app (universal
 * and app links); anywhere else it opens the web app's copy of this page.
 */
export default function Verify() {
  const theme = useTheme();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const { ready, finishSignIn } = useStore();
  const [failure, setFailure] = useState<string | null>(null);
  const error = token ? failure : 'This link is missing its sign-in code. Ask for a new one.';
  const started = useRef(false);

  useEffect(() => {
    // Wait for the device's tasks to be open, so they can move into the account.
    if (!ready || !token || started.current) return;
    started.current = true;
    finishSignIn(String(token))
      .then(() => router.replace('/'))
      .catch((e) => setFailure(e instanceof AccountError ? e.message : 'Signing in didn’t work. Check your connection and try again.'));
  }, [ready, token, finishSignIn]);

  return (
    <Screen>
      {error ? (
        <>
          <Text style={{ color: theme.text, fontSize: 16, marginTop: 24 }}>{error}</Text>
          <Button label="Back to sign in" onPress={() => router.replace('/account')} />
        </>
      ) : (
        <>
          <ActivityIndicator style={{ marginTop: 48 }} color={theme.primary} />
          <Text style={{ color: theme.muted, textAlign: 'center' }}>Signing you in…</Text>
        </>
      )}
    </Screen>
  );
}
