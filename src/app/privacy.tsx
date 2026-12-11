import { Button, FieldGroup, Host, Text } from '@expo/ui';
import { Linking } from 'react-native';

const EFFECTIVE_DATE = 'December 11, 2026';
const CONTACT_URL = 'https://github.com/jameslporter/life-flow/issues';

/**
 * The app's privacy policy. Its web build, /privacy on the self-hosted web app, is the
 * public URL listed in the app stores (see docs/self-hosting.md). The old GitHub Pages
 * address was https://jameslporter.github.io/life-flow/privacy.
 */
const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: 'The short version',
    body: [
      'Life flow keeps your tasks and settings on your device (and in your phone’s own backup, if you have it turned on). There are no accounts and no tracking. The iPhone and Android apps send anonymous performance and crash diagnostics to Expo, the service the app is built on, so we can find slow screens and crashes. These never include your tasks, and we never sell or share them for advertising.',
    ],
  },
  {
    title: 'What the app stores',
    body: [
      'The tasks you create, the days you check them off and your settings (such as your reminder time) are saved on your device, in the app’s own storage. On the web version they are saved in your browser’s storage for this site.',
      'Life flow has no backend of its own, and your tasks, check-offs and settings are never sent to us or to anyone else.',
      'Backups: so you don’t lose your tasks when you change or reset your phone, the app lets your phone’s own backup include its data. On iPhone this is iCloud Backup or a backup to your computer; on Android it is your Google account backup or a device-to-device transfer. These backups are made and stored by Apple or Google under your account and their privacy terms, only if you have backup turned on. We never have access to them. You can turn backup off in your device’s settings.',
    ],
  },
  {
    title: 'Performance and crash diagnostics',
    body: [
      'The iPhone and Android apps use Expo Observe, a service from Expo (the company whose tools the app is built with), to measure how the app performs. When you use the app, it sends Expo:',
      '• Performance data, such as how long the app and each screen take to start and become ready.\n• Crash data and other diagnostics, such as error details, the app and operating system version, the device model, battery and thermal state, network type and timing summaries of the app’s network requests.\n• Which screens you open (screen names only, such as “Today” or “All tasks”).\n• A random ID created when the app is installed, so data from the same install can be grouped together. It is not tied to your name, account, advertising ID or any other app.',
      'This data never includes your tasks, their text, your check-offs or your reminder settings. It is not linked to your identity and is not used to track you or to show you ads. Expo processes it for us as a service provider under its own privacy policy, and keeps it for 90 days.',
      'The web version of Life flow does not send this data.',
    ],
  },
  {
    title: 'What we don’t collect',
    body: [
      'We don’t collect personal information such as your name, email address, contacts or location.',
      'Life flow has no advertising and no third-party tracking code. It does not track you across other apps or websites.',
    ],
  },
  {
    title: 'Permissions',
    body: [
      'Notifications: when you first open the app, Life flow asks to send notifications for the morning reminder, which is on by default. Reminders are scheduled on your device as local notifications; nothing is sent through a push server. On Android the same permission is used to pin the current part of your day’s tasks to your notifications so you can check them off there.',
      'Live Activity (iPhone): when it is on (the default), your tasks for the current part of the day appear on the Lock Screen and in the Dynamic Island. This is shown by your device and is not sent anywhere.',
      'Home screen widget: the widget shows your tasks for the current part of the day. To do this the app shares your task list with its own widget through storage on your device.',
      'Background refresh: the app may run briefly in the background so the widget and reminders stay up to date. This happens on your device; the only data it may send is the anonymous diagnostics described above.',
      'You can turn any of these off at any time in the app’s Reminders screen or in your device’s settings.',
    ],
  },
  {
    title: 'Sharing and selling',
    body: [
      'We don’t sell your data or share it for advertising. The only data that leaves the app is the anonymous diagnostics described above, which Expo processes for us as a service provider.',
    ],
  },
  {
    title: 'Keeping and deleting your data',
    body: [
      'Your data stays on your device until you delete it. You can delete individual tasks in the app, or remove everything by uninstalling the app. On the web, clearing this site’s data in your browser removes it.',
      'If your phone’s backup is on, a copy may also be kept in that backup until you delete it through Apple or Google. Because we hold no copy of your tasks, we can’t recover them for you.',
      'Anonymous diagnostics are deleted automatically after 90 days. Because they are not linked to you, we can’t find the data from your install on request, but uninstalling the app stops any more from being sent.',
    ],
  },
  {
    title: 'Children',
    body: [
      'Life flow is a general-audience app. It does not knowingly collect personal information from anyone, including children under 13.',
    ],
  },
  {
    title: 'Changes to this policy',
    body: [
      'If this policy changes, the new version will be posted on this page with a new effective date. If the app starts collecting any other kind of data, this policy will be updated before that happens.',
    ],
  },
  {
    title: 'Contact',
    body: ['Questions about this policy? Open an issue on the project’s GitHub page.'],
  },
];

export default function Privacy() {
  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        <FieldGroup.Section>
          <Text textStyle={{ fontSize: 22, fontWeight: 'bold' }}>Life flow privacy policy</Text>
          <Text>{`Effective ${EFFECTIVE_DATE}`}</Text>
        </FieldGroup.Section>
        {SECTIONS.map((s) => (
          <FieldGroup.Section key={s.title} title={s.title}>
            <Text>{s.body.join('\n\n')}</Text>
            {s.title === 'Contact' && (
              <Button label="Open GitHub issues" variant="text" onPress={() => Linking.openURL(CONTACT_URL)} />
            )}
          </FieldGroup.Section>
        ))}
      </FieldGroup>
    </Host>
  );
}
