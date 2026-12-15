import { beforeEach, test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

// Same start as today.e2e.ts: a fresh install, with the notification prompt answered on iOS.
beforeEach(async ({ app, device }) => {
  await app.clearState();
  try {
    await device.alert('accept');
  } catch {
    // No prompt: permission was already answered on this device.
  }
});

// A screen opened straight from a link, with nothing behind it to go back to, shows a
// Home link in its header (src/app/_layout.tsx). Starting the app from the link makes
// the account page the only screen, as it is after a sign-in link opens it.
test('the account page opened from a link has a way Home', async ({ device, screen }) => {
  await device.closeApp();
  await device.openLink('lifeflow://account');
  await expect(screen.getByText('Account and sync')).toBeVisible();
  await screen.getByText('Home', { exact: true }).tap();
  await expect(screen.getByText(/^today$/i)).toBeVisible();
});
