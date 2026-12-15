import { Redirect, router, Stack } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { describeSchedule } from '@/lib/schedule';
import { useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { GROUPS } from '@/lib/types';

const plural = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`;

/**
 * A device's first sign-in to an account, when it has tasks of its own: lists them so the
 * person picks which go into the account. Nothing syncs until they choose. The ones they
 * leave out stay on this device's own list and come back if it signs out.
 */
export default function ChooseTasks() {
  const theme = useTheme();
  const { ready, pendingSignIn, finishFirstSignIn } = useStore();
  // Starts from the device's own tasks ticked and untouched starter tasks not.
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState<'add' | 'skip' | null>(null);
  const [failed, setFailed] = useState(false);

  if (!ready) return null;
  // Nothing waiting, e.g. after it was answered in another tab or opened directly.
  if (!pendingSignIn) return <Redirect href="/" />;

  const tasks = pendingSignIn.tasks;
  const selected = chosen ?? new Set(tasks.filter((t) => !t.starter).map((t) => t.task.id));
  const allChosen = tasks.every((t) => selected.has(t.task.id));
  const device = Platform.OS === 'web' ? 'this browser' : 'this device';

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };

  const finish = async (kind: 'add' | 'skip', ids: string[]) => {
    setBusy(kind);
    setFailed(false);
    try {
      await finishFirstSignIn(ids);
      router.replace('/');
    } catch (e) {
      console.warn('[life-flow] Finishing sign-in failed', e);
      setFailed(true);
      setBusy(null);
    }
  };

  const text = { color: theme.text, fontSize: 16, lineHeight: 22 };
  const muted = { color: theme.muted, fontSize: 14, lineHeight: 20 };

  return (
    <>
      {/* No way back or Home: Home brings this question straight back until it's answered. */}
      <Stack.Screen options={{ gestureEnabled: false, headerBackVisible: false, headerLeft: () => null }} />
      <Screen>
        <View style={{ gap: 8, marginTop: 12 }}>
          <Text style={[styles.title, { color: theme.text }]}>Add this device’s tasks to your account?</Text>
          <Text style={text}>
            You’re signed in as {pendingSignIn.email}. Tick the tasks on {device} that you want in your account; they’ll
            sync to your other devices.
          </Text>
          <Text style={muted}>
            Unticked tasks aren’t added or synced. They’re kept on {device}, out of sight while you’re signed in,
            and come back if you sign out.
          </Text>
        </View>

        <Pressable
          onPress={() => setChosen(new Set(allChosen ? [] : tasks.map((t) => t.task.id)))}
          accessibilityRole="button"
          hitSlop={8}
          style={{ alignSelf: 'flex-start' }}>
          <Text style={{ color: theme.primary, fontWeight: '600' }}>{allChosen ? 'Untick all' : 'Tick all'}</Text>
        </Pressable>

        {GROUPS.map((g) => {
          const items = tasks.filter((t) => t.task.group === g.key);
          if (items.length === 0) return null;
          return (
            <View key={g.key} style={{ gap: 8 }}>
              <Text style={[styles.groupTitle, { color: theme.groups[g.key] }]}>
                {g.emoji} {g.label}
              </Text>
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                {items.map(({ task, starter }, i) => {
                  const on = selected.has(task.id);
                  return (
                    <Pressable
                      key={task.id}
                      onPress={() => toggle(task.id)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
                      <View
                        style={[
                          styles.check,
                          { borderColor: theme.groups[g.key] },
                          on && { backgroundColor: theme.groups[g.key] },
                        ]}>
                        {on && <Text style={styles.checkMark}>✓</Text>}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontSize: 16 }}>{task.title}</Text>
                        <Text style={{ color: theme.muted, fontSize: 12 }}>
                          {describeSchedule(task.schedule)}
                          {starter ? ' · Example task' : ''}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}

        {failed && (
          <Text style={[text, { color: theme.danger }]}>Something went wrong saving your choice. Try again.</Text>
        )}

        <Button
          label={selected.size > 0 ? `Add ${plural(selected.size)} to my account` : 'Continue without adding tasks'}
          busy={busy === 'add'}
          disabled={busy !== null}
          onPress={() => finish('add', [...selected])}
        />
        {selected.size > 0 && (
          <Button
            kind="plain"
            label="Don’t add any"
            busy={busy === 'skip'}
            disabled={busy !== null}
            onPress={() => finish('skip', [])}
          />
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '700' },
  groupTitle: { fontSize: 18, fontWeight: '700' },
  card: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontWeight: '800', fontSize: 14 },
});
