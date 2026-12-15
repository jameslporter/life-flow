import { Button, FieldGroup, Host, Text } from '@expo/ui';
import { Linking } from 'react-native';

// Update this when the version with accounts and sync goes live.
const EFFECTIVE_DATE = 'December 15, 2026';
const CONTACT_URL = 'https://github.com/jameslporter/life-flow/issues';

/**
 * The app's privacy policy. Its web build, https://app.mindall.app/privacy, is the
 * public URL listed in the app stores (see docs/self-hosting.md). The old GitHub Pages
 * address was https://jameslporter.github.io/life-flow/privacy.
 */
const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: 'The short version',
    body: [
      'MindAll works without an account, and then your tasks and settings stay on your device (and in your phone’s own backup, if you have it turned on).',
      'If you choose to sign in, we keep your email address and your task list on our server so your tasks are the same on every device you sign in on. We use them only to run that sync.',
      'The iPhone and Android apps also send anonymous performance and crash diagnostics to Expo, the service the app is built on, so we can find slow screens and crashes. These never include your tasks or your email address. There is no tracking, and we never sell or share your data for advertising.',
    ],
  },
  {
    title: 'Without an account',
    body: [
      'The tasks you create, the days you check them off and your settings (such as your reminder time) are saved on your device, in the app’s own storage. On the web version they are saved in your browser’s storage for this site. Without an account, your tasks, check-offs and settings are never sent to us or to anyone else.',
      'Backups: so you don’t lose your tasks when you change or reset your phone, the app lets your phone’s own backup include its data. On iPhone this is iCloud Backup or a backup to your computer; on Android it is your Google account backup or a device-to-device transfer. These backups are made and stored by Apple or Google under your account and their privacy terms, only if you have backup turned on. We never have access to them. You can turn backup off in your device’s settings.',
    ],
  },
  {
    title: 'With an account (optional)',
    body: [
      'Signing in is optional. You sign in with your email address: we email you a link that signs you in, so there is no password.',
      'What we keep: your email address; your tasks and the days you checked them off, with the time of each change (so every device shows the same list); and a sign-in session for each device you sign in on, with the time it was made. Your reminder settings stay on each device.',
      'When you first sign in, the tasks already on that device are added to your account.',
      'Where it is kept: on a server we run ourselves. Sign-in emails are sent through Resend, an email delivery service, which receives your email address and the sign-in link only to deliver the email.',
      'Your IP address is used for a short time to limit how many sign-in emails can be requested, and is not stored with your account.',
      'Your tasks are sent over an encrypted connection and are stored on our server so they can sync. We look at them only if you ask us to help with a problem.',
    ],
  },
  {
    title: 'Performance and crash diagnostics',
    body: [
      'The iPhone and Android apps use Expo Observe, a service from Expo (the company whose tools the app is built with), to measure how the app performs. When you use the app, it sends Expo:',
      '• Performance data, such as how long the app and each screen take to start and become ready.\n• Crash data and other diagnostics, such as error details, the app and operating system version, the device model, battery and thermal state, network type and timing summaries of the app’s network requests.\n• Which screens you open (screen names only, such as “Today” or “All tasks”).\n• A random ID created when the app is installed, so data from the same install can be grouped together. It is not tied to your name, email address, account, advertising ID or any other app.',
      'This data never includes your tasks, their text, your check-offs, your reminder settings or your email address. It is not linked to your identity and is not used to track you or to show you ads. Expo processes it for us as a service provider under its own privacy policy, and keeps it for 90 days.',
      'The web version of MindAll does not send this data.',
    ],
  },
  {
    title: 'What we don’t collect',
    body: [
      'Apart from your email address if you sign in, we don’t collect personal information such as your name, contacts or location.',
      'MindAll has no advertising and no third-party tracking code. It does not track you across other apps or websites.',
    ],
  },
  {
    title: 'Permissions',
    body: [
      'Notifications: when you first open the app, MindAll asks to send notifications for the morning reminder, which is on by default. Reminders are scheduled on your device as local notifications and aren’t sent through a push server. If you sign in, the app also gives our server a push token for your phone so we can tell you when someone invites you to share tasks, or when the person you share with shares a task with you or gives you one. Those notifications, which include the inviter’s name and the task’s title, are delivered through Expo’s push service and then Apple or Google. Signing out or deleting your account removes your phone’s token from our server. On Android the same permission is used to pin the current part of your day’s tasks to your notifications so you can check them off there.',
      'Live Activity (iPhone): when it is on (the default), your tasks for the current part of the day appear on the Lock Screen and in the Dynamic Island. This is shown by your device and is not sent anywhere.',
      'Home screen widget: the widget shows your tasks for the current part of the day. To do this the app shares your task list with its own widget through storage on your device.',
      'Background refresh: the app may run briefly in the background so the widget and reminders stay up to date. This happens on your device; the only data it may send is the anonymous diagnostics described above.',
      'You can turn any of these off at any time in the app’s Reminders screen or in your device’s settings.',
    ],
  },
  {
    title: 'Sharing and selling',
    body: [
      'We don’t sell your data or share it for advertising. The only other companies involved are Resend, which delivers the sign-in emails, and Expo, which processes the anonymous diagnostics and delivers push notifications (through Apple and Google) for us as a service provider, as described above.',
    ],
  },
  {
    title: 'Keeping and deleting your data',
    body: [
      'Without an account, your data stays on your device until you delete it. You can delete individual tasks in the app, or remove everything by uninstalling the app. On the web, clearing this site’s data in your browser removes it.',
      'With an account, we keep your email address and tasks until you delete your account. You can do that at any time in the app, under Account and sync: it deletes your account, your sessions and your synced tasks from our server straight away, and signs out your other devices. Copies in our server backups are gone within 30 days. Signing out without deleting your account removes your tasks from that device only.',
      'If your phone’s backup is on, a copy may also be kept in that backup until you delete it through Apple or Google.',
      'Anonymous diagnostics are deleted automatically after 90 days. Because they are not linked to you, we can’t find the data from your install on request, but uninstalling the app stops any more from being sent.',
    ],
  },
  {
    title: 'Children',
    body: [
      'MindAll is a general-audience app. It is not directed at children under 13, and we don’t knowingly create accounts for them.',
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
    body: ['Questions about this policy, or about your account? Open an issue on the project’s GitHub page.'],
  },
];

export default function Privacy() {
  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        <FieldGroup.Section>
          <Text textStyle={{ fontSize: 22, fontWeight: 'bold' }}>MindAll privacy policy</Text>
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
