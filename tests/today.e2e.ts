import { test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

// A fresh install starts with a few sample tasks (see seed() in src/lib/store.tsx).
// "Drink a glass of water" repeats every day, so it shows on Today whatever the weekday.
const SAMPLE_TASK = 'Drink a glass of water';

test('Today lists the sample tasks for a new install', async ({ app, screen }) => {
  await app.clearState();
  // The "Today" heading is drawn in capitals, and devices report the text as shown.
  await expect(screen.getByText(/^today$/i)).toBeVisible();
  await expect(screen.getByText('Morning', { exact: false })).toBeVisible();
  await expect(screen.getByText(SAMPLE_TASK, { exact: false })).toBeVisible();
});

test('tapping a task checks it off', async ({ app, screen }) => {
  await app.clearState();
  await expect(screen.getByText('0 of', { exact: false })).toBeVisible();
  await screen.getByText(SAMPLE_TASK, { exact: false }).tap();
  await expect(screen.getByText('1 of', { exact: false })).toBeVisible();
});

test('All tasks opens from the header', async ({ app, screen }) => {
  await app.clearState();
  await screen.getByText('All tasks').tap();
  await expect(screen.getByText('Drag ≡ to change the order', { exact: false })).toBeVisible();
});
