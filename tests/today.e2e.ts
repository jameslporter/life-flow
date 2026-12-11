import { beforeEach, test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

// A fresh install starts with a few sample tasks (see seed() in src/lib/store.tsx).
// "Drink a glass of water" repeats every day, so it shows on Today whatever the weekday.
const SAMPLE_TASK = 'Drink a glass of water';

// Each test starts from a fresh install's data. iOS simulators can't grant notification
// permission ahead of time, so accept the app's prompt if it shows. On Android the
// permission is granted before launch (see e2e.config.ts), so no prompt appears there.
beforeEach(async ({ app, device }) => {
  await app.clearState();
  try {
    await device.alert('accept');
  } catch {
    // No prompt: permission was already answered on this device.
  }
});

test('Today lists the sample tasks for a new install', async ({ screen }) => {
  // The "Today" heading is drawn in capitals, and devices report the text as shown.
  await expect(screen.getByText(/^today$/i)).toBeVisible();
  await expect(screen.getByText('Morning', { exact: false })).toBeVisible();
  await expect(screen.getByText(SAMPLE_TASK, { exact: false })).toBeVisible();
});

test('tapping a task checks it off', async ({ screen }) => {
  await expect(screen.getByText('0 of', { exact: false })).toBeVisible();
  await screen.getByText(SAMPLE_TASK, { exact: false }).tap();
  await expect(screen.getByText('1 of', { exact: false })).toBeVisible();
});

test('All tasks opens from the header', async ({ screen }) => {
  await screen.getByText('All tasks').tap();
  await expect(screen.getByText('Drag ≡ to change the order', { exact: false })).toBeVisible();
});
