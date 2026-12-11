import { Button, FieldGroup, Host, Picker, Row, Spacer, Switch, Text } from '@expo/ui';
import { router } from 'expo-router';
import { Alert, Platform } from 'react-native';

import { activityName, glanceSupported, syncActivity } from '@/lib/glance';
import { remindersSupported, requestReminderPermission } from '@/lib/reminders';
import { useStore } from '@/lib/store';
import { useHomeWidget } from '@/lib/useHomeWidget';

// Every 15 minutes from 5:00 to 11:45, stored as minutes after midnight.
const TIMES = Array.from({ length: 28 }, (_, i) => 5 * 60 + i * 15);

function formatTime(minutes: number) {
  const d = new Date();
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function notify(title: string, message: string) {
  if (Platform.OS === 'web') return;
  Alert.alert(title, message);
}

export default function Reminders() {
  const { settings, updateSettings, tasks, completions } = useStore();
  const widget = useHomeWidget();
  const time = settings.reminderHour * 60 + settings.reminderMinute;

  const setReminder = async (on: boolean) => {
    if (on && !(await requestReminderPermission())) {
      notify('Notifications are off', 'Turn on notifications for Life flow in Settings to get the morning reminder.');
      return;
    }
    updateSettings({ reminderEnabled: on });
  };

  // Android shows the task list as a notification, which needs permission first.
  const canNotify = async () => {
    if (Platform.OS !== 'android' || (await requestReminderPermission())) return true;
    notify('Notifications are off', 'Turn on notifications for Life flow in Settings to pin your tasks.');
    return false;
  };

  const startNow = async () => {
    if (await canNotify()) syncActivity(tasks, completions, { start: true });
  };

  const setStartOnOpen = async (on: boolean) => {
    if (on && !(await canNotify())) return;
    updateSettings({ liveActivityOnOpen: on });
  };

  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        {remindersSupported ? (
          <FieldGroup.Section title="Morning reminder">
            <Switch label="Remind me each morning" value={settings.reminderEnabled} onValueChange={setReminder} />
            <Row alignment="center">
              <Text>Time</Text>
              <Spacer />
              <Picker
                selectedValue={time}
                enabled={settings.reminderEnabled}
                onValueChange={(v) => updateSettings({ reminderHour: Math.floor(v / 60), reminderMinute: v % 60 })}>
                {TIMES.map((m) => (
                  <Picker.Item key={m} label={formatTime(m)} value={m} />
                ))}
              </Picker>
            </Row>
            <FieldGroup.SectionFooter>
              <Text>Sent only on days that have tasks. Tap it to see your tasks for the morning.</Text>
            </FieldGroup.SectionFooter>
          </FieldGroup.Section>
        ) : (
          <FieldGroup.Section title="Morning reminder">
            <Text>Morning reminders, the widget and the task list on your Lock Screen work in the iOS and Android apps.</Text>
          </FieldGroup.Section>
        )}

        {glanceSupported && (
          <FieldGroup.Section title={activityName}>
            <Switch
              label="Start when I open the app"
              value={settings.liveActivityOnOpen}
              onValueChange={setStartOnOpen}
            />
            <Button label="Start it now" variant="text" onPress={startNow} />
            <FieldGroup.SectionFooter>
              <Text>
                {(Platform.OS === 'ios'
                  ? 'Shows the tasks for the current part of the day on the Lock Screen and Dynamic Island. '
                  : 'Pins the tasks for the current part of the day to your notifications so you can check them off there. ') +
                  'It also starts when you tap the morning reminder, and goes away once everything for today is done.'}
              </Text>
            </FieldGroup.SectionFooter>
          </FieldGroup.Section>
        )}

        {widget.canAdd && (
          <FieldGroup.Section title="Home screen widget">
            <Button label="Add to home screen" variant="text" onPress={widget.add} />
            <FieldGroup.SectionFooter>
              <Text>
                {widget.placed
                  ? 'The widget is on your home screen. You can add another copy, for example on a second page.'
                  : 'Shows the tasks for the current part of the day on your home screen so you can check them off there.'}
              </Text>
            </FieldGroup.SectionFooter>
          </FieldGroup.Section>
        )}

        <FieldGroup.Section title="About">
          <Button label="Privacy policy" variant="text" onPress={() => router.push('/privacy')} />
          <FieldGroup.SectionFooter>
            <Text>Your tasks stay on this device unless you sign in to sync them. Life flow has no ads or tracking.</Text>
          </FieldGroup.SectionFooter>
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  );
}
