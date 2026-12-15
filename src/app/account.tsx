import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { SharingSection } from '@/components/SharingSection';
import { cleanCode, isWholeCode } from '@/lib/signInCode';
import { AccountError, useStore, type SyncStatus } from '@/lib/store';
import { useTheme } from '@/lib/theme';

const STATUS: Record<SyncStatus, string> = {
  off: 'Not syncing.',
  connecting: 'Connecting…',
  synced: 'Up to date. Changes on your other devices show up here as they happen.',
  offline: 'Can’t reach the server right now. Your changes are saved here and sync when it’s back.',
  'signed-out': 'Your sign-in has ended. Sign in again to keep syncing; your tasks are still here.',
  deleted: 'This account was deleted.',
};

function confirm(title: string, message: string, action: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: 'destructive', onPress: () => resolve(true) },
    ])
  );
}

const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

export default function AccountScreen() {
  const theme = useTheme();
  const {
    syncAvailable,
    account,
    syncStatus,
    requestSignInLink,
    finishSignInWithCode,
    signOut,
    deleteAccount,
    sharingAvailable,
  } = useStore();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'code' | 'signOut' | 'delete' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof AccountError ? e.message : 'Something went wrong. Check your connection and try again.');
      if (e instanceof AccountError && e.code === 'SESSION_EXPIRED') setSentTo(null);
    } finally {
      setBusy(null);
    }
  };

  const sendLink = (to: string) =>
    run('send', async () => {
      await requestSignInLink(to);
      setSentTo(to.trim());
      setCode('');
    });

  const signInWithTheCode = () =>
    run('code', async () => {
      if (!sentTo) return;
      await finishSignInWithCode(sentTo, code);
      // Home sends a first sign-in on to choosing which of this device's tasks to add.
      router.replace('/');
    });

  const text = { color: theme.text, fontSize: 16, lineHeight: 22 };
  const muted = { color: theme.muted, fontSize: 14, lineHeight: 20 };

  // The email also has a code, for when its link opens in a browser instead of the app.
  const codeEntry = sentTo && (
    <View style={{ gap: 8 }}>
      <Text style={text}>Or type the 6-digit code from the email:</Text>
      <TextInput
        value={code}
        onChangeText={(s) => setCode(cleanCode(s))}
        placeholder="123456"
        placeholderTextColor={theme.muted}
        keyboardType="number-pad"
        inputMode="numeric"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        returnKeyType="go"
        onSubmitEditing={() => isWholeCode(code) && signInWithTheCode()}
        accessibilityLabel="Sign-in code"
        style={[
          styles.input,
          styles.code,
          { color: theme.text, backgroundColor: theme.card, borderColor: theme.border },
        ]}
      />
      <Button label="Sign in with the code" busy={busy === 'code'} disabled={!isWholeCode(code)} onPress={signInWithTheCode} />
    </View>
  );

  if (!syncAvailable) {
    return (
      <Screen>
        <Text style={[text, { marginTop: 12 }]}>
          Syncing between devices isn’t set up in this version of MindAll yet. Your tasks are saved on this device.
        </Text>
      </Screen>
    );
  }

  if (account) {
    const needsLink = syncStatus === 'signed-out';
    return (
      <Screen>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={muted}>Signed in as</Text>
          <Text style={[text, { fontWeight: '600' }]}>{account.email}</Text>
          <Text style={[muted, { marginTop: 8 }]}>{STATUS[syncStatus]}</Text>
        </View>

        {needsLink && (
          <Button label={sentTo ? 'Send the link again' : 'Email me a sign-in link'} busy={busy === 'send'} onPress={() => sendLink(account.email)} />
        )}
        {sentTo && <Text style={text}>Check your email at {sentTo} and open the link on this device.</Text>}
        {needsLink && codeEntry}
        {message && <Text style={[text, { color: theme.danger }]}>{message}</Text>}

        {sharingAvailable && !needsLink && <SharingSection />}

        <Button
          kind="plain"
          label="Sign out"
          busy={busy === 'signOut'}
          onPress={async () => {
            const ok = await confirm(
              'Sign out?',
              'Your tasks stay in your account. This device stops syncing and goes back to its own list.',
              'Sign out'
            );
            if (ok) run('signOut', signOut);
          }}
        />

        <View style={{ gap: 8, marginTop: 24 }}>
          <Text style={muted}>
            Deleting your account removes your email address and every task synced to it from the server, and signs
            out all your devices. If you share tasks with someone, that stops too. It can’t be undone.
          </Text>
          <Button
            kind="danger"
            label="Delete account"
            busy={busy === 'delete'}
            onPress={async () => {
              const ok = await confirm(
                'Delete your account?',
                `This deletes ${account.email} and all its tasks from the server and from this device. It can’t be undone.`,
                'Delete'
              );
              if (ok) run('delete', deleteAccount);
            }}
          />
          {message?.startsWith('For your safety') && (
            <Button kind="plain" label="Email me a sign-in link" busy={busy === 'send'} onPress={() => sendLink(account.email)} />
          )}
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <Text style={[text, { marginTop: 12 }]}>
        Sign in to keep your tasks in step on your phone and on the web. There’s no password: we email you a link
        and a code, and either one signs you in.
      </Text>
      <Text style={muted}>After you sign in, you choose which of the tasks on this device go into your account.</Text>

      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        placeholderTextColor={theme.muted}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        inputMode="email"
        returnKeyType="send"
        onSubmitEditing={() => looksLikeEmail(email) && sendLink(email)}
        accessibilityLabel="Email address"
        style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
      />
      <Button
        label={sentTo ? 'Send another link' : 'Email me a sign-in link'}
        busy={busy === 'send'}
        disabled={!looksLikeEmail(email)}
        onPress={() => sendLink(email)}
      />
      {sentTo && (
        <Text style={text}>
          We sent a link to {sentTo}. Open it on this device within 10 minutes. If it doesn’t arrive, check your spam
          folder.
        </Text>
      )}
      {codeEntry}
      {message && <Text style={[text, { color: theme.danger }]}>{message}</Text>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 2, marginTop: 12 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  code: { fontSize: 24, letterSpacing: 6, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
