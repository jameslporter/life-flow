import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { displayName } from '@/lib/sharing';
import { SharingError, useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';

const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

function confirm(title: string, message: string, action: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: 'destructive', onPress: () => resolve(true) },
    ])
  );
}

/**
 * Account and sync's part for sharing tasks with one other person: invite them by email,
 * answer an invite, or stop sharing.
 */
export function SharingSection() {
  const theme = useTheme();
  const { sharing, partner, refreshSharing, inviteToShare, cancelInvite, acceptInvite, declineInvite, stopSharing } =
    useStore();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Ask the server when the screen opens, and every few seconds while an invite waits for an
  // answer, so the screen changes as soon as the other person accepts.
  useFocusEffect(
    useCallback(() => {
      refreshSharing();
    }, [refreshSharing])
  );
  const waiting = !!sharing?.sent && !partner;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(refreshSharing, 10_000);
    return () => clearInterval(timer);
  }, [waiting, refreshSharing]);

  const run = async (kind: string, action: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof SharingError ? e.message : 'Something went wrong. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const text = { color: theme.text, fontSize: 16, lineHeight: 22 };
  const muted = { color: theme.muted, fontSize: 14, lineHeight: 20 };
  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];

  let body: React.ReactNode;
  if (!sharing) {
    body = <Text style={muted}>Checking…</Text>;
  } else if (partner) {
    const name = displayName(partner);
    body = (
      <>
        <View style={card}>
          <Text style={muted}>Sharing tasks with</Text>
          <Text style={[text, { fontWeight: '600' }]}>{name}</Text>
          {name !== partner.email && <Text style={muted}>{partner.email}</Text>}
        </View>
        <Text style={muted}>
          When you add or edit a task, choose who does it: you, both of you (either one can check it off), or {name}.
        </Text>
        <Button
          kind="plain"
          label="Stop sharing"
          busy={busy === 'stop'}
          onPress={async () => {
            const ok = await confirm(
              'Stop sharing tasks?',
              `This stops sharing for both of you. You each keep the shared tasks that were yours or both of yours; tasks that were ${name}’s go with them.`,
              'Stop sharing'
            );
            if (ok) run('stop', stopSharing);
          }}
        />
      </>
    );
  } else {
    body = (
      <>
        {sharing.received.map((invite) => (
          <View key={invite.id} style={[card, { gap: 10 }]}>
            <Text style={text}>
              {displayName(invite.from)} ({invite.from.email}) wants to share tasks with you.
            </Text>
            <Button label="Accept" busy={busy === `accept-${invite.id}`} onPress={() => run(`accept-${invite.id}`, () => acceptInvite(invite.id))} />
            <Button kind="plain" label="No thanks" busy={busy === `decline-${invite.id}`} onPress={() => run(`decline-${invite.id}`, () => declineInvite(invite.id))} />
          </View>
        ))}
        {sharing.sent ? (
          <>
            <Text style={text}>
              Waiting for {sharing.sent.email} to accept. They’ll see your invite in MindAll once they sign in with
              that address.
            </Text>
            <Button kind="plain" label="Cancel the invite" busy={busy === 'cancel'} onPress={() => run('cancel', cancelInvite)} />
          </>
        ) : (
          <>
            <Text style={muted}>
              Share tasks with someone, like a partner or housemate. You can give them a task, or share one that
              either of you can check off. They need to sign in to MindAll with the address you invite.
            </Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="their@example.com"
              placeholderTextColor={theme.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              inputMode="email"
              returnKeyType="send"
              onSubmitEditing={() => looksLikeEmail(email) && run('invite', () => inviteToShare(email))}
              accessibilityLabel="Their email address"
              style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
            />
            <Button
              label="Invite"
              busy={busy === 'invite'}
              disabled={!looksLikeEmail(email)}
              onPress={() => run('invite', () => inviteToShare(email))}
            />
          </>
        )}
      </>
    );
  }

  return (
    <View style={{ gap: 10, marginTop: 16 }}>
      <Text style={[styles.heading, { color: theme.muted }]}>Shared tasks</Text>
      {body}
      {message && <Text style={[text, { color: theme.danger }]}>{message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 2 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
});
