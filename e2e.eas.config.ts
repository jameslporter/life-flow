import { expoSimulators } from '@e2e-dev/eas';
import { mobile } from '@e2e-dev/mobile';
import type { E2EConfig } from 'e2e';

import config from './e2e.config';

// Runs the same tests on Expo Simulators: cloud iOS Simulators and Android Emulators.
// Each target starts one billed session for the run and stops it when the run ends.
//
//   E2E_IOS_BUILD_ID=<id> bun run test:e2e:eas --target ios
//   E2E_ANDROID_BUILD_ID=<id> bun run test:e2e:eas --target android
//
// The build ids come from `bunx eas-cli build --profile e2e-simulator --platform ios|android`.
// Signs in with EXPO_TOKEN, or the account from `bunx eas-cli login`.
const bundleId = 'com.hackerswagger.lifeflow';
const permissions = { notifications: 'grant' } as const;

// Short limits so a run that dies doesn't keep a session (and its billing) going.
const limits = { maxIdleTimeMinutes: 5, maxDurationMinutes: 30, tags: ['e2e'] };

export default {
  ...config,
  targets: [
    {
      name: 'ios',
      engine: mobile({
        platform: 'ios',
        device: expoSimulators({ ...limits, buildId: process.env.E2E_IOS_BUILD_ID }),
        // Drawing touches into a recording is very slow on a remote iOS Simulator.
        videoTouches: false,
      }),
      app: { bundleId, permissions },
    },
    {
      name: 'android',
      engine: mobile({
        platform: 'android',
        device: expoSimulators({ ...limits, buildId: process.env.E2E_ANDROID_BUILD_ID }),
      }),
      app: { bundleId, permissions },
    },
  ],
} satisfies E2EConfig;
