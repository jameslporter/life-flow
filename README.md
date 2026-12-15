# MindAll

A small Expo Router app (iOS, Android, web) that reminds you of your daily tasks, grouped into **Morning**, **Work**, and **Evening**. New tasks repeat on weekdays (Mon–Fri) by default; switch a task to **All week** or pick individual days.

The web version is self-hosted; see [docs/self-hosting.md](docs/self-hosting.md).

## Features (v1)

- Today view with tasks grouped by part of the day, tap to check off
- Week strip to look at any day this week
- Add, edit, and delete tasks; choose Weekdays, All week, or specific days
- Data saved on the device through TinyBase: SQLite (expo-sqlite) on the phones, IndexedDB on the web
- Optional sign-in by emailed link to sync tasks across phones and the web ([docs/sync-and-sign-in.md](docs/sync-and-sign-in.md))

## Develop

```bash
bun install
bun start          # Expo dev server (press w for web, a for Android, i for iOS)
bun run typecheck
bun run export:web # static web build in dist/
```

Routes live in `src/app/`, shared code in `src/lib/` and `src/components/`. The sync and sign-in server is its own package in `server/`:

```bash
cd server
bun install
bun run test       # node --test, needs Node 22.18 or newer
bun run typecheck
```

This app uses native modules (`expo-widgets`, `expo-background-task`, `modules/widget-props`) that aren't in Expo Go, so `bun start` needs a development build installed on the simulator/device/emulator — see below.

## Deploy

The web app and the sync and sign-in server run in Docker on a Linux desktop at home, behind a shared front door (one Caddy that takes ports 80 and 443 and handles HTTPS) that other apps on the same desktop can use too. [docs/self-hosting.md](docs/self-hosting.md) walks through the setup: `compose.yaml` is MindAll's stack, `deploy/frontdoor/` is the front door, and `scripts/update-docker.sh` rebuilds and restarts this app only. [docs/sync-and-sign-in.md](docs/sync-and-sign-in.md) covers email, turning on sign-in and backups (`scripts/backup-docker.sh`). GitHub Actions checks that the web export builds (`web.yml`), runs the server's tests (`server.yml`) and builds both Docker images (`docker.yml`).

## Development builds (CNG)

There's no `ios/` or `android/` directory in this repo — Expo's Continuous Native Generation (CNG) creates native projects on demand from `app.json` and the config plugins, and they're gitignored. Never hand-edit generated `ios/`/`android/` folders; change native behavior through `app.json` or a config plugin instead.

Because this app has native modules (`expo-widgets`, `expo-background-task`, `modules/widget-props`), it needs a development build rather than Expo Go:

```bash
bun run android   # bunx expo run:android — builds + installs on an emulator/device, needs Android Studio's SDK
bun run ios       # bunx expo run:ios — builds + installs on a simulator/device, needs Xcode (macOS only)
```

Rebuild only when native deps change (new library with native code, config plugin change, or `app.json` edit); otherwise `bun start` reuses the installed dev client. To build in the cloud instead of locally, use the `development` EAS profile below.

## Native builds with EAS

EAS is already set up for this project: `app.json` has `extra.eas.projectId`/`owner`, and this GitHub repo is connected on expo.dev so workflows can run.

`eas.json` has three build profiles:

- `development`: a dev-client build for testing on your own devices (cloud equivalent of `expo run:android|ios` above)
- `preview`: an internal build (APK on Android) to share with testers
- `production`: store builds, with version numbers managed by EAS

`.eas/workflows/release.yml` builds both platforms on EAS and submits iOS to TestFlight and Android to the Google Play internal track. Start it from the Workflows tab on expo.dev or with `bunx eas-cli workflow:run release.yml`.

### GitHub Actions

These workflows in `.github/workflows/` run by hand from the repo's Actions tab ("Run workflow"):

- **EAS build iOS** (`eas-build-ios.yml`) and **EAS build Android** (`eas-build-android.yml`): pick a profile (`production`, `preview` or `development`). Tick **submit** on a production build to send it to TestFlight or the Play internal track as soon as EAS finishes it. The job hands the build to EAS and ends right away; follow it on expo.dev.
- **EAS submit to stores** (`eas-submit.yml`): sends the latest finished build for iOS, Android or both.

Secrets and credentials:

- **`EXPO_TOKEN`** (GitHub repo secret, the only one needed). Create an access token at expo.dev → Account settings → Access tokens, then add it in GitHub under Settings → Secrets and variables → Actions → New repository secret.
- **Apple and Google credentials stay on EAS, not in GitHub.** The workflows run non-interactively, so set them up once from your machine first (steps 3 and 4 above): iOS signing and an App Store Connect API key (`bunx eas-cli credentials -p ios`), and the Google Play service account key (`bunx eas-cli credentials -p android`).
- **`ascAppId`** for iOS submits: non-interactive submits need the App Store Connect app id. Find it in App Store Connect → the app → App Information → Apple ID, and add it to `eas.json` under `submit.production.ios.ascAppId`.

Manual commands:

```bash
bunx eas-cli@latest build --profile development --platform android   # cloud dev-client build
bunx eas-cli@latest build --profile production --platform all
bunx eas-cli@latest submit --profile production --platform all
```

### Over-the-air updates (EAS Update)

`expo-updates` lets a store build download new JavaScript and assets without going through app review. Each build profile has a matching channel in `eas.json` (`development`, `preview`, `production`).

- **EAS update** (`eas-update.yml`) runs on every push to `main` (skipping Markdown and store-asset-only changes) and publishes to the `production` channel. You can also start it by hand from the Actions tab. It uses the same `EXPO_TOKEN` secret.
- Updates only reach builds with a matching runtime version. `app.json` uses the `fingerprint` policy, so adding a native package, changing a config plugin or touching `modules/` changes the runtime: ship that as a new store build. JS-only changes go out as updates.
- Builds made before `expo-updates` was added can't receive updates. Make one new production build to start.

Publish by hand: `bunx eas-cli update --channel preview --message "Try this"` (use any channel).

## Performance monitoring (Expo Observe)

`expo-observe` reports startup and per-screen timings from release builds to Expo Observe (debug builds send nothing). `src/app/_layout.tsx` turns it on with the Expo Router integration, and the Today screen marks the app as interactive once saved tasks have loaded. It's a native module, so data starts with the next store build. View it on expo.dev under the project's **Observe** tab, or from the terminal with the `bunx eas-cli observe:` commands, such as `observe:routes`.

## Unit tests

Small tests for app logic that doesn't need a device live in `tests/unit/*.test.ts` and run with Node's own test runner: `bun run test:unit` (Node 22.18 or newer, which runs TypeScript directly). The web build check on GitHub runs them on every pull request.

## End-to-end tests

Tests live in `tests/*.e2e.ts` and use [e2e](https://docs.expo.dev/guides/using-e2e/), which drives a release build of the app on an iOS Simulator or Android Emulator. They need Node.js 22.22.3+ (or 24.8+).

- **Local simulator:** install a release build (`bunx expo run:ios --configuration Release` or `bunx expo run:android --variant release`), then `bun run test:e2e`.
- **Expo Simulators (cloud, billed per session minute, paid plans):** make a build with the `e2e-simulator` profile, then pass its id:

  ```bash
  bunx eas-cli build --profile e2e-simulator --platform ios
  E2E_IOS_BUILD_ID=<build id> bun run test:e2e:eas --target ios
  ```

  The `e2e-simulator` profile builds an iOS Simulator `.app` and an Android `.apk` (store `.aab` files can't be installed on a simulator). Sessions stop when the run ends, or after 5 idle minutes.
- **Expo Workflows:** `.eas/workflows/e2e-tests.yml` (iOS) and `.eas/workflows/e2e-tests-android.yml` (Android) each build the simulator app and run the tests on Expo Simulators. Start one from the Workflows tab on expo.dev or with `bunx eas-cli workflow:run e2e-tests.yml` (or `e2e-tests-android.yml`).

Results go to `.e2e/report.json`, with a screenshot and screen dump for each failure in `.e2e/artifacts/`.

## Claude Code

`.claude/settings.json` enables Expo's official Claude Code plugin (`expo@claude-plugins-official`), so Claude sessions in this repo get the Expo skills.

## Morning reminder, Live Activity and widgets

- **Morning reminder** (iOS and Android): on by default for new installs (the app asks for notification permission on first launch); change it under **Reminders** on the Today screen and pick a time. It's a local notification, sent only on days that have tasks.
- **Live Activity** (iPhone, iOS 17+): shows the tasks for the current part of the day on the Lock Screen and Dynamic Island. Tap a task to check it off. `src/widgets/TasksActivity.tsx`.
- **Pinned notification** (Android): the Android counterpart, an ongoing notification listing the current tasks with tap-to-check. `src/widgets/AndroidTasksNotification.tsx`.
- **Home screen widget** "Today": iOS in `src/widgets/TodayWidget.tsx`, Android in `src/widgets/AndroidTodayWidget.tsx`. Tap a task to check it off on the widget.

The Live Activity / pinned notification starts when you tap the morning reminder (or whenever the app opens, which is on by default for new installs). Checking off the last task in a part of the day moves it on to the next part that still has tasks, and it goes away once nothing is left for today. On iOS, presses on the Live Activity are handled natively by `modules/activity-checks` (it updates the activity and records the check-off for the app), because the app's JavaScript may not be running when the button is pressed. A background task (`src/lib/backgroundRefresh.native.ts`) moves the widget and activity on to the next part of the day about every 30 minutes; the period start times are in `src/lib/periods.ts`.

Everything is drawn with Expo UI through `expo-widgets` (SwiftUI on iOS, Jetpack Compose / Glance on Android). The one piece of native code is `modules/widget-props`, a small local module that reads an Android widget's state so the app can pick up check-offs made on it.

These need a development or store build (not Expo Go). The iOS widget extension and its App Group (`group.com.jameslporter.lifeflow`) are created by the `expo-widgets` config plugin, and EAS sets up the matching Apple identifiers on the next `eas build`.
