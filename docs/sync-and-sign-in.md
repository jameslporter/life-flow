# Sync and sign-in

Signing in is optional. Someone who signs in gets the same task list on every phone and browser they sign in on. Sign-in is by email: the app asks for an address, and the server emails a link and a 6-digit code. Tapping the link signs that device in; when the link opens in a browser instead of the app, typing the code into the app does the same. There are no passwords.

It runs in Docker on the Linux desktop, next to the web app ([self-hosting.md](self-hosting.md) sets up Docker and the front door):

- **`server/`** is one small Node process in its own container. It runs [Better Auth](https://www.better-auth.com) (open source, MIT) with its magic-link and email-code plugins for sign-in, and TinyBase's WebSocket sync server for the task lists. It keeps two SQLite files in the `mindall_data` Docker volume: `auth.db` (accounts and sessions) and `sync.db` (everyone's lists).
- **The web container's Caddy** serves the web app and passes `/api/*`, `/sync/*` and the two files under `/.well-known/` to the server container. The web app, the sign-in API and sync share one address, so there is no cross-site setup.
- **[Resend](https://resend.com)** delivers the sign-in emails, through its API and official Node library.

`extra.syncEnabled` in `app.json` is `true`, so every build made from now on offers sign-in. Set it to `false` to hide sign-in everywhere again; the app then works on its own as before.

## 1. The addresses

MindAll uses the domain `mindall.app`:

| Address | What it's for |
|---|---|
| `https://app.mindall.app` | The web app, the sign-in API, sync, the privacy policy (`/privacy`) and the files that let sign-in links open the phone app. They must share one address so the web app's sign-in cookie is first-party. |
| `mail.mindall.app` | Resend's sending domain for the sign-in emails (step 2). It only needs DNS records, no server. |
| `mindall.app` | Free for a landing page later, or a redirect to the web app. |

These are already set in `app.json` (`extra.serverUrl`, `ios.associatedDomains`, `android.intentFilters`), in `server/.env.example` (`PUBLIC_URL`) and in the front door's `Caddyfile`. [self-hosting.md](self-hosting.md) points `app.mindall.app` at your home IP address and forwards ports 80 and 443 to the desktop. `.app` domains only work over HTTPS, which the front door's Caddy sets up by itself.

Sign-in is on in `app.json`, so release a new phone build only once the server is running (step 4), and no one is offered sign-in before it works.

## 2. Set up Resend for the sign-in emails

The server sends each sign-in email through Resend's API. Resend's free plan covers 3,000 emails a month and 100 a day (from its pricing page on December 11, 2026), and each sign-in is one email.

1. **Make an account** at resend.com.
2. **Add a sending domain.** Use a subdomain of your domain, `mail.mindall.app`, as Resend recommends: it keeps the sign-in emails' reputation separate from any other mail on the domain. Resend shows a few DNS records (DKIM, and SPF for the subdomain). Add them at your DNS provider and wait for Resend to show the domain as verified. Adding a DMARC record is optional and helps the emails reach inboxes.
3. **Make an API key** under API Keys with **Sending access** only, limited to that domain. Resend shows it once, so put it straight into `RESEND_API_KEY` in `server.env` (step 3).
4. **Set `MAIL_FROM`** to an address on that domain, such as `MindAll <sign-in@mail.mindall.app>`. It doesn't need a mailbox.

Until the domain is verified, Resend refuses the emails. The app then says the email couldn't be sent, and the server's log (`docker compose logs server`) shows Resend's reason.

Resend's Node library is the only code that knows about the email service (`server/src/mail.ts`). Moving to another service means changing that one function to call its library.

## 3. Fill in the server's settings

The server reads its settings from `server.env` in the repo checkout on the desktop. Git ignores that file, so the secrets stay on the machine:

```bash
cp server/.env.example server.env
chmod 600 server.env
openssl rand -base64 32     # a value for BETTER_AUTH_SECRET
nano server.env             # BETTER_AUTH_SECRET, RESEND_API_KEY, MAIL_FROM; PUBLIC_URL is already app.mindall.app
```

The visitor's address for rate limiting is already set up: the front door puts it in `X-Real-IP`, replacing any value the visitor sends, and `compose.yaml` tells the server to read it, so the limit on sign-in emails (5 a minute from one address) applies per visitor rather than to everyone at once. Then start or update MindAll with `./scripts/update-docker.sh` ([self-hosting.md](self-hosting.md)) and check from outside your home network:

```bash
curl https://app.mindall.app/healthz                      # ok
curl https://app.mindall.app/.well-known/assetlinks.json  # [] until step 5
```

## 4. Turn on sign-in and try it on the web

`extra.syncEnabled` is already `true` in `app.json`. Run `./scripts/update-docker.sh` so the web app at `https://app.mindall.app` shows sign-in. Open it, tap **Sign in to sync your tasks across your devices**, enter your email and open the link from the email. The link opens `/auth/verify` on the site, which signs that browser in. If the browser has tasks of its own, it then lists them and you choose which go into the account.

To test on your own machine without sending email, set `MAIL_TRANSPORT=log` and the server prints each link and code to its log instead.

## 5. Links that open the app

On a phone, the link in the email should open the app rather than the browser. That needs two values in `server.env`, which the server publishes under `/.well-known/`:

- **`APPLE_TEAM_ID`**: in your Apple Developer account, Membership details.
- **`ANDROID_CERT_SHA256`**: the app signing key's SHA-256 fingerprint, in Google Play Console under Test and release → App integrity → App signing. Builds installed outside the Play Store are signed with the upload key instead; `bunx eas-cli credentials -p android` shows it. Put both in, separated by a comma.

Restart the server after changing them (`docker compose up -d server`).

iOS also needs the Associated Domains capability on the app id. EAS Build turns it on for you when it sees `associatedDomains` in `app.json`.

If the link still opens in the browser, the code in the same email signs the app in: open **Account and sync** in the app and type it under the email address. To get the link opening the app on Android:

- Open `https://app.mindall.app/.well-known/assetlinks.json` and check that it lists the app signing key's fingerprint from Play Console.
- Android checks that file when the app is installed or updated, and doesn't check again on its own. If the phone couldn't reach the site then (the server was asleep or off, say), uninstall and reinstall the app, or turn the link on by hand: Settings → Apps → MindAll → Open by default → Add links.
- With the phone plugged in, `adb shell pm get-app-links com.hackerswagger.lifeflow` shows whether Android accepted the link (`verified`), and `adb shell pm verify-app-links --re-verify com.hackerswagger.lifeflow` checks again.

## 6. Ship a new store build

The phones need a new store build for any of this: the new native modules (`expo-secure-store`, `expo-network`), the associated domains and the Android link handling are native changes that an EAS Update can't deliver. Run the production builds as usual, once the server is running and step 5 is done.

Until a phone has the new build, sign-in links open in the browser and sign in the web app there instead.

## 7. Update the store listings

The app now collects an email address and stores tasks on your server for people who sign in. Before the new build goes out:

- **Privacy policy:** `src/app/privacy.tsx` is updated in this change. Its effective date should match the day the new version goes live, and it promises that server backups are gone within 30 days, so keep backups for at most that long (step 8), or change the wording.
- **App Store Connect, App Privacy:** add Contact Info → Email Address and User Content → Other User Content, both used for App Functionality and linked to the user, not used for tracking.
- **Google Play, Data safety:** add Personal info → Email address and App activity → Other user-generated content, collected for App functionality, optional, encrypted in transit, and deletable on request.
- **Google Play, account deletion:** Play asks for a web address where people can delete their account. `https://app.mindall.app/account` works: sign in there and tap Delete account.

## 8. Backups

Accounts and lists live in the `mindall_data` Docker volume. `scripts/backup-docker.sh` copies both databases out of the running server with SQLite's own backup, so each copy is consistent, into `/var/backups/mindall`. Back that folder up off the machine, for example with restic, keeping 30 days to match the privacy policy:

```bash
sudo ./scripts/backup-docker.sh
restic backup /var/backups/mindall && restic forget --keep-within 30d --prune
```

Run both nightly from root's crontab or a systemd timer. `BETTER_AUTH_SECRET` signs sessions, so keep a copy of `server.env` somewhere safe too, or everyone has to sign in again after a restore.

To restore, stop the server, copy the two files back into the volume and start it again:

```bash
docker compose stop server
docker compose cp /var/backups/mindall/auth.db server:/data/auth.db
docker compose cp /var/backups/mindall/sync.db server:/data/sync.db
docker compose start server
```

## How it behaves

- **Each account has a Personal list.** The server keeps it at `/sync/<account id>/personal`, and only that account's session can open it.
- **Two accounts can share tasks** (see *Sharing tasks* below). The shared list lives at `/sync/shared/<list id>`, and only the two people sharing it can open it.
- **Edits merge field by field.** If two devices change the same task while one is offline, the later change to each field wins when they reconnect.
- **First sign-in on a device** asks before anything from that device goes into the account. Once the link is opened, the app lists the device's tasks (the *Your tasks* screen, `src/app/auth/choose-tasks.tsx`) and the person ticks the ones to add, with their check-offs. Tasks they made, edited or checked off start ticked; the starter tasks a new install comes with start unticked and are marked as examples. Nothing syncs until they choose, and the question comes back if the app is closed first.
- **Tasks left unticked** aren't added or synced. They stay on that device's own list, out of sight while it's signed in, and come back if it signs out. A device with nothing but untouched starter tasks isn't asked, and its starters stay out of the account.
- **A brand-new account** with no tasks at all gets the starters after its first sync, so the list isn't empty, when the device that signed in left its starters out.
- **Signing out** removes the account's tasks from that device and goes back to the device's own list: the tasks it didn't add on first sign-in, or the starter tasks. The tasks stay in the account.
- **Deleting the account** (Account and sync → Delete account) removes the account, its sessions and its list from the server at once, and signs out the user's other devices. It asks for a sign-in from the last day; otherwise the app offers a fresh link.
- **Sessions last 90 days** and renew when the app is used.
- **Offline** the app works as before and syncs when it's back online.

## Sharing tasks

Two people link their accounts from Account and sync → *Shared tasks*:

- **Inviting.** One person types the other's email address. No email goes out. If that address already has a MindAll account, its phones get a push notification (see below); either way the other person sees the invite at the top of Today and in Account and sync the next time they open the app signed in with that address, and accepts or declines it there. An invite lasts 14 days, and each account can have one invite out at a time.
- **One partner per account.** Accepting creates a shared list for the two of them. Someone already sharing has to stop before they can share with someone else.
- **Who does it.** While sharing, each task has a *Who does it* choice: *Me* (the default), *Both of us* or the other person. *Me* tasks stay in the Personal list and the other person never sees them. *Both of us* and the other person's tasks move into the shared list. A *Both of us* task shows on both people's Today, and either one can check it off; Today says who did. A task for the other person shows only on their Today, and on All tasks for whoever set it.
- **Stopping.** Either person can stop sharing, and deleting either account stops it too. Each person keeps the shared tasks that were theirs or both people's, with their check-offs, in their Personal list; the other person's tasks go with them. The server then deletes the shared list.
- **The server** keeps who shares with whom in two tables in `auth.db` (`share_member`, `share_invite`), which it creates on start, and serves `/api/sharing`. An app pointed at an older server that has no `/api/sharing` hides the *Shared tasks* section.

## Push notifications

Signed-in phones get push notifications from the server, sent through Expo's push service, which passes them to Apple (APNs) and Google (FCM). The server sends:

- **An invite to share tasks**, to the invited address's account if it has one. Sending the same invite again within an hour doesn't notify twice.
- **Tasks shared with you or given to you**: when the person you share with adds a *Both of us* task or one for you, or moves one of theirs over to you. Changes made together (a few seconds apart) arrive as one notification, like "Ann shared 3 tasks with you". Editing a task that's already yours doesn't notify.

How it fits together:

- **The app** (`src/lib/push.native.ts`, `src/components/PushSync.tsx`) asks for notification permission after sign-in (the OS asks only once), gets the phone's Expo push token and sends it to `POST /api/push/register`. Signing out calls `/api/push/unregister` first. Tapping an invite opens Account and sync; tapping a task notification opens All tasks. The web app gets no push notifications.
- **The server** keeps tokens in `push_token` in `auth.db` (made on start), and forgets a phone when Expo says it's no longer registered or the account is deleted. `server/src/notifications.ts` decides what each notification says; `server/src/push.ts` delivers them.
- **Android channels.** Each kind of notification has an Android channel, so people can turn kinds off in Android's settings. Today there's one, *Shared tasks*.
- **Adding a kind of notification:** add its message to `messages` in `server/src/notifications.ts` and call it where the event happens on the server; in the app, add its `kind` and, if it needs one, a channel in `src/lib/push.native.ts`, and its tap action in `PushSync.tsx`.
- **`EXPO_ACCESS_TOKEN`** (optional, in `server.env`): only needed if you turn on *enhanced push security* for the project on expo.dev.

### One-time setup of the push credentials

Expo holds the credentials; the server needs none.

1. **Android (Firebase):** in the [Firebase Console](https://console.firebase.google.com), make a project (or use one) and add an Android app with the package `com.hackerswagger.lifeflow`. Download its `google-services.json` into the repo root, and add `"googleServicesFile": "./google-services.json"` under `android` in `app.json`. That file holds only public identifiers, so it can be committed. Then in Firebase *Project settings → Service accounts*, generate a private key, and upload that JSON to Expo: `bunx eas-cli credentials` → Android → production → Google Service Account → *Manage your Google Service Account Key for Push Notifications (FCM V1)* → upload. Don't commit that key file (`.gitignore` covers the usual `*-firebase-adminsdk-*.json` name).
2. **iPhone (APNs):** run `bunx eas-cli credentials` → iOS → production, and let it set up push notifications and make an Apple Push Notifications key when it asks (it signs in to the Apple Developer account). The app's push entitlement is already in the build through the `expo-notifications` plugin.
3. **Build:** Android needs a new build for `google-services.json`. Both need a build made after the credentials are in place to get push tokens; until then the app quietly skips registering.
4. **Try it:** sign in on a phone, then send it a test from [expo.dev/notifications](https://expo.dev/notifications) with the token, or invite that account from another one.

