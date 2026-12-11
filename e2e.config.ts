import { mobile } from '@e2e-dev/mobile';
import type { E2EConfig } from 'e2e';

// End-to-end tests for Life flow, run with `bun run test:e2e`.
// They drive a release build of the app on a local iOS Simulator or Android Emulator.
// To run them on a cloud simulator from Expo instead, use e2e.eas.config.ts.
const bundleId = 'com.hackerswagger.lifeflow';

// The app asks for notification permission on first launch. On Android, granting it
// up front keeps the system prompt from covering the screen during a test. iOS
// simulators can't change notification permission that way, so on iOS the tests
// answer the prompt instead (see tests/today.e2e.ts).
const permissions = { notifications: 'grant' } as const;

export default {
  targets: [
    {
      name: 'ios',
      engine: mobile({ platform: 'ios' }),
      app: { bundleId },
    },
    {
      name: 'android',
      engine: mobile({ platform: 'android' }),
      app: { bundleId, permissions },
    },
  ],
  workers: 1,
} satisfies E2EConfig;
