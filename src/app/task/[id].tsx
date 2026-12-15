import { Host, Picker } from '@expo/ui';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Screen } from '@/components/Screen';
import { addDays, dateKey, fromDateKey } from '@/lib/dates';
import { formatShortDate } from '@/lib/schedule';
import { displayName } from '@/lib/sharing';
import { useStore, type Who } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { ALL_WEEK, DAY_SHORT, DISPLAY_ORDER, GROUPS, Group, Schedule, WEEKDAYS } from '@/lib/types';

/** How far ahead a one-off task can be planned. */
const ONE_OFF_DAYS_AHEAD = 120;

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** Pre-render the "new task" page for the web build. Saved tasks only exist on the device. */
export async function generateStaticParams(): Promise<{ id: string }[]> {
  return [{ id: 'new' }];
}

export default function EditTask() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ id: string; group?: string }>();
  const { ready, allTasks, addTask, updateTask, deleteTask, partner, whoDoes } = useStore();
  const isNew = params.id === 'new';
  const existing = allTasks.find((t) => t.id === params.id);

  const initialGroup = (GROUPS.some((g) => g.key === params.group) ? params.group : 'morning') as Group;
  const [title, setTitle] = useState('');
  const [group, setGroup] = useState<Group>(initialGroup);
  const [days, setDays] = useState<number[]>(WEEKDAYS);
  const [kind, setKind] = useState<Schedule['kind']>('weekly');
  const [date, setDate] = useState(() => dateKey(new Date()));
  const [who, setWho] = useState<Who>('me');
  const [loadedId, setLoadedId] = useState<string | null>(null);

  // Fill the form once the task is available (storage loads asynchronously).
  useEffect(() => {
    if (existing && loadedId !== existing.id) {
      setTitle(existing.title);
      setGroup(existing.group);
      setKind(existing.schedule.kind);
      if (existing.schedule.kind === 'weekly') setDays(existing.schedule.days);
      else setDate(existing.schedule.date);
      setWho(whoDoes(existing));
      setLoadedId(existing.id);
    }
  }, [existing, loadedId, whoDoes]);

  const allWeek = ALL_WEEK.every((d) => days.includes(d));
  const weekdaysOnly = days.length === WEEKDAYS.length && WEEKDAYS.every((d) => days.includes(d));
  const canSave = title.trim().length > 0 && (kind === 'once' || days.length > 0);

  // Today through the next few months, plus the task's own date if it has passed.
  const dateOptions = useMemo(() => {
    const today = new Date();
    const keys = Array.from({ length: ONE_OFF_DAYS_AHEAD }, (_, i) => dateKey(addDays(today, i)));
    if (!keys.includes(date)) keys.unshift(date);
    return keys;
  }, [date]);

  const save = () => {
    if (!canSave) return;
    const schedule: Schedule = kind === 'weekly' ? { kind, days: [...days].sort() } : { kind, date };
    const input = { title: title.trim(), group, schedule, ...(partner ? { who } : {}) };
    if (existing) updateTask(existing.id, input);
    else addTask(input);
    close();
  };

  const toggleDay = (d: number) =>
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  if (ready && !isNew && !existing) {
    return (
      <Screen>
        <Text style={{ color: theme.text, paddingTop: 24 }}>That task no longer exists.</Text>
      </Screen>
    );
  }

  const chip = (active: boolean, color = theme.primary) => [
    styles.chip,
    { borderColor: active ? color : theme.border, backgroundColor: active ? color : theme.card },
  ];

  return (
    <>
      <Stack.Screen options={{ title: isNew ? 'New task' : 'Edit task' }} />
      <Screen>
        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.muted }]}>Task</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Take vitamins"
            placeholderTextColor={theme.muted}
            autoFocus={isNew}
            onSubmitEditing={save}
            style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
          />
        </View>

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.muted }]}>Part of the day</Text>
          <View style={styles.chips}>
            {GROUPS.map((g) => {
              const active = group === g.key;
              return (
                <Pressable key={g.key} onPress={() => setGroup(g.key)} style={chip(active, theme.groups[g.key])}>
                  <Text style={{ color: active ? '#fff' : theme.text, fontWeight: '600' }}>
                    {g.emoji} {g.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {partner && (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.muted }]}>Who does it</Text>
            <View style={[styles.toggleRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
              {(
                [
                  ['me', 'Me'],
                  ['both', 'Both of us'],
                  ['partner', displayName(partner)],
                ] as const
              ).map(([k, label]) => (
                <Pressable
                  key={k}
                  style={[styles.segment, who === k && { backgroundColor: theme.primary }]}
                  onPress={() => setWho(k)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: who === k }}>
                  <Text
                    numberOfLines={1}
                    style={{ color: who === k ? theme.primaryText : theme.text, fontWeight: '600' }}>
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: theme.muted, fontSize: 13 }}>
              {who === 'both'
                ? `On both your lists. When either of you checks it off, it’s done for both.`
                : who === 'partner'
                  ? `On ${displayName(partner)}’s list for them to check off. You see it in All tasks.`
                  : existing && existing.listId !== 'personal'
                    ? `On your list. ${displayName(partner)} still sees it in All tasks.`
                    : `Only on your list.`}
            </Text>
          </View>
        )}

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.muted }]}>When</Text>
          <View style={[styles.toggleRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {(
              [
                ['weekly', 'Repeats'],
                ['once', 'One day'],
              ] as const
            ).map(([k, label]) => (
              <Pressable
                key={k}
                style={[styles.segment, kind === k && { backgroundColor: theme.primary }]}
                onPress={() => setKind(k)}>
                <Text style={{ color: kind === k ? theme.primaryText : theme.text, fontWeight: '600' }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {kind === 'weekly' ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.muted }]}>Repeats on</Text>
            <View style={[styles.toggleRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Pressable
                style={[styles.segment, weekdaysOnly && { backgroundColor: theme.primary }]}
                onPress={() => setDays(WEEKDAYS)}>
                <Text style={{ color: weekdaysOnly ? theme.primaryText : theme.text, fontWeight: '600' }}>Weekdays</Text>
              </Pressable>
              <Pressable
                style={[styles.segment, allWeek && { backgroundColor: theme.primary }]}
                onPress={() => setDays(ALL_WEEK)}>
                <Text style={{ color: allWeek ? theme.primaryText : theme.text, fontWeight: '600' }}>All week</Text>
              </Pressable>
            </View>
            <View style={styles.chips}>
              {DISPLAY_ORDER.map((d) => {
                const active = days.includes(d);
                return (
                  <Pressable key={d} onPress={() => toggleDay(d)} style={[chip(active), styles.dayChip]}>
                    <Text style={{ color: active ? theme.primaryText : theme.text }}>{DAY_SHORT[d]}</Text>
                  </Pressable>
                );
              })}
            </View>
            {days.length === 0 && <Text style={{ color: theme.danger }}>Pick at least one day.</Text>}
          </View>
        ) : (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.muted }]}>On</Text>
            <View style={[styles.dateBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Host matchContents>
                <Picker selectedValue={date} onValueChange={setDate}>
                  {dateOptions.map((k) => (
                    <Picker.Item key={k} label={dayLabel(k)} value={k} />
                  ))}
                </Picker>
              </Host>
            </View>
          </View>
        )}

        <Pressable
          onPress={save}
          disabled={!canSave}
          style={[styles.button, { backgroundColor: theme.primary, opacity: canSave ? 1 : 0.4 }]}>
          <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 16 }}>
            {isNew ? 'Add task' : 'Save changes'}
          </Text>
        </Pressable>

        {existing && (
          <Pressable
            onPress={() => {
              deleteTask(existing.id);
              close();
            }}
            style={[styles.button, { borderWidth: 1, borderColor: theme.border }]}>
            <Text style={{ color: theme.danger, fontWeight: '600' }}>Delete task</Text>
          </Pressable>
        )}
      </Screen>
    </>
  );
}

function dayLabel(key: string) {
  const today = dateKey(new Date());
  if (key === today) return `Today, ${formatShortDate(fromDateKey(key))}`;
  if (key === dateKey(addDays(new Date(), 1))) return `Tomorrow, ${formatShortDate(fromDateKey(key))}`;
  return formatShortDate(fromDateKey(key));
}

const styles = StyleSheet.create({
  field: { gap: 8, paddingTop: 4 },
  label: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  dayChip: { minWidth: 52, alignItems: 'center' },
  toggleRow: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 4, gap: 4 },
  segment: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 9 },
  dateBox: { borderWidth: 1, borderRadius: 12, padding: 6, alignItems: 'flex-start' },
  button: { alignItems: 'center', padding: 16, borderRadius: 14 },
});
