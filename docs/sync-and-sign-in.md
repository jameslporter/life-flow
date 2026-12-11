# Sync and sign-in

Signing in is optional. Someone who signs in gets the same task list on every phone and browser they sign in on. Sign-in is by email: the app asks for an address, the server emails a link, and tapping the link signs that device in. There are no passwords.

Everything runs on the Linux desktop that already serves the web app:

- **`server/`** is one small Node process. It runs [Better Auth](https://www.better-auth.com) (open source, MIT) with its magic-link plugin for sign-in, and TinyBase's WebSocket sync server for the task lists. It keeps two SQLite files: `auth.db` (accounts and sessions) and `sync.db` (everyone's lists).
- **Caddy** serves the web app as before and passes `/api/*`, `/sync/*` and the two files under `/.well-known/` to the server on `127.0.0.1:8048`. The web app, the sign-in API and sync share one address, so there is no cross-site setup.
- **[Resend](https://resend.com)** delivers the sign-in emails, through its API and official Node library.

Until `extra.syncEnabled` in `app.json` is `true`, the app hides sign-in everywhere and works as before.

## 1. The addresses

MindAll uses the domain `mindall.app`:

| Address | What it's for |
|---|---|
| `https://app.mindall.app` | The web app, the sign-in API, sync, the privacy policy (`/privacy`) and the files that let sign-in links open the phone app. They must share one address so the web app's sign-in cookie is first-party. |
| `mail.mindall.app` | Resend's sending domain for the sign-in emails (step 2). It only needs DNS records, no server. |
| `mindall.app` | Free for a landing page later, or a redirect to the web app. |

These are already set in `app.json` (`extra.serverUrl`, `ios.associatedDomains`, `android.intentFilters`) and in `server/.env.example` (`PUBLIC_URL`).

Point `app.mindall.app` at the desktop with a Cloudflare Tunnel: move the domain's DNS to Cloudflare (a free account works), install `cloudflared`, create a tunnel and route `app.mindall.app` to `http://localhost:8080` (see [Running several apps on the desktop](#running-several-apps-on-the-desktop)). `.app` domains only work over HTTPS, which the tunnel provides.

Sign-in stays hidden until `extra.syncEnabled` in `app.json` is `true`. Turn it on once the server is running (step 4), so no build offers sign-in before it works.

## 2. Set up Resend for the sign-in emails

The server sends each sign-in email through Resend's API. Resend's free plan covers 3,000 emails a month and 100 a day (from its pricing page on December 11, 2026), and each sign-in is one email.

1. **Make an account** at resend.com.
2. **Add a sending domain.** Use a subdomain of your domain, `mail.mindall.app`, as Resend recommends: it keeps the sign-in emails' reputation separate from any other mail on the domain. Resend shows a few DNS records (DKIM, and SPF for the subdomain). Add them at your DNS provider and wait for Resend to show the domain as verified. Adding a DMARC record is optional and helps the emails reach inboxes.
3. **Make an API key** under API Keys with **Sending access** only, limited to that domain. Resend shows it once, so put it straight into `RESEND_API_KEY` in `/etc/life-flow/server.env` (step 3).
4. **Set `MAIL_FROM`** to an address on that domain, such as `Life flow <sign-in@mail.mindall.app>`. It doesn't need a mailbox.

Until the domain is verified, Resend refuses the emails. The app then says the email couldn't be sent, and the server's log (`journalctl -u life-flow-server`) shows Resend's reason.

Resend's Node library is the only code that knows about the email service (`server/src/mail.ts`). Moving to another service means changing that one function to call its library.

## 3. Install the server

On the desktop, in the checkout of this repo (with mise, or Node 22.18 or newer and bun):

```bash
# Settings and secrets, readable only by root. systemd reads the file before starting the server.
sudo mkdir -p /etc/life-flow
sudo install -m 600 server/.env.example /etc/life-flow/server.env
sudoedit /etc/life-flow/server.env      # PUBLIC_URL, BETTER_AUTH_SECRET, RESEND_API_KEY, MAIL_FROM, ...
openssl rand -base64 32                 # a value for BETTER_AUTH_SECRET

# Code, packages and a copy of Node in /srv/life-flow-server
./scripts/update-server.sh

# The service: its own user that exists only while it runs, data in /var/lib/life-flow
sudo cp deploy/life-flow-server.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now life-flow-server
journalctl -u life-flow-server -f
```

With Cloudflare Tunnel, set `CLIENT_IP_HEADERS=cf-connecting-ip` so the limit on sign-in emails (5 a minute from one address) applies per visitor rather than to everyone at once.

Then use the updated [`deploy/Caddyfile.example`](../deploy/Caddyfile.example) in `/etc/caddy/Caddyfile` and reload Caddy. Check from outside your home network:

```bash
curl https://app.mindall.app/healthz                      # ok
curl https://app.mindall.app/.well-known/assetlinks.json  # [] until step 5
```

To update later: `git pull`, then `./scripts/update-server.sh` (it restarts the service) and `./scripts/update-web.sh`.

## 4. Turn on sign-in and try it on the web

Set `extra.syncEnabled` to `true` in `app.json`, then run `./scripts/update-web.sh` so the web app at `https://app.mindall.app` shows sign-in. Open it, tap **Sign in to sync your tasks across your devices**, enter your email and open the link from the email. The link opens `/auth/verify` on the site, which signs that browser in. The tasks that were already in that browser are added to the account.

To test on your own machine without sending email, set `MAIL_TRANSPORT=log` and the server prints each link to its log instead.

## 5. Links that open the app

On a phone, the link in the email should open the app rather than the browser. That needs two values in `server.env`, which the server publishes under `/.well-known/`:

- **`APPLE_TEAM_ID`**: in your Apple Developer account, Membership details.
- **`ANDROID_CERT_SHA256`**: the app signing key's SHA-256 fingerprint, in Google Play Console under Test and release → App integrity → App signing. Builds installed outside the Play Store are signed with the upload key instead; `bunx eas-cli credentials -p android` shows it. Put both in, separated by a comma.

Restart the server after changing them (`sudo systemctl restart life-flow-server`).

iOS also needs the Associated Domains capability on the app id. EAS Build turns it on for you when it sees `associatedDomains` in `app.json`.

## 6. Ship a new store build

The phones need a new store build for any of this: the new native modules (`expo-secure-store`, `expo-network`), the associated domains and the Android link handling are native changes that an EAS Update can't deliver. Run the production builds as usual, once `extra.syncEnabled` is `true` and step 5 is done.

Until a phone has the new build, sign-in links open in the browser and sign in the web app there instead.

## 7. Update the store listings

The app now collects an email address and stores tasks on your server for people who sign in. Before the new build goes out:

- **Privacy policy:** `src/app/privacy.tsx` is updated in this change. Its effective date should match the day the new version goes live, and it promises that server backups are gone within 30 days, so keep backups for at most that long (step 8), or change the wording.
- **App Store Connect, App Privacy:** add Contact Info → Email Address and User Content → Other User Content, both used for App Functionality and linked to the user, not used for tracking.
- **Google Play, Data safety:** add Personal info → Email address and App activity → Other user-generated content, collected for App functionality, optional, encrypted in transit, and deletable on request.
- **Google Play, account deletion:** Play asks for a web address where people can delete their account. `https://app.mindall.app/account` works: sign in there and tap Delete account.

## 8. Backups

Everything is in `/var/lib/life-flow`. Copy the databases with SQLite's own backup so the copy is consistent while the server runs, then back up the copies, for example with restic:

```bash
sudo mkdir -p /var/backups/life-flow
for db in auth sync; do
  sudo sqlite3 /var/lib/life-flow/$db.db ".backup /var/backups/life-flow/$db.db"
done
# then: restic backup /var/backups/life-flow, keeping 30 days (restic forget --keep-within 30d --prune)
```

Run it nightly from a systemd timer or root's crontab. `BETTER_AUTH_SECRET` signs sessions: keep a copy of `/etc/life-flow/server.env` somewhere safe too, or everyone has to sign in again after a restore.

## How it behaves

- **One list per account** for now. The server keeps it at `/sync/<account id>/personal`, and only that account's session can open it. Shared lists are phase 3.
- **Edits merge field by field.** If two devices change the same task while one is offline, the later change to each field wins when they reconnect.
- **First sign-in on a device** adds that device's tasks to the account. The starter tasks a new install comes with are dropped if the account already has them, so they aren't doubled.
- **Signing out** removes the account's tasks from that device and goes back to the device's own list. The tasks stay in the account.
- **Deleting the account** (Account and sync → Delete account) removes the account, its sessions and its list from the server at once, and signs out the user's other devices. It asks for a sign-in from the last day; otherwise the app offers a fresh link.
- **Sessions last 90 days** and renew when the app is used.
- **Offline** the app works as before and syncs when it's back online.

## Running several apps on the desktop

The same pattern keeps several apps on one machine from getting in each other's way:

- **One way in.** One Cloudflare Tunnel and one Caddy for every app. Each app gets its own hostname (`app.mindall.app`, `otherapp.example.com`); the tunnel sends every hostname to Caddy, and Caddy picks the app by hostname. Nothing is opened on the router.
- **A port range per app, on 127.0.0.1 only.** Life flow uses 8040–8049 (Caddy's web block on 8080 is the tunnel's entry point). Give the next app 8050–8059, and keep a list in a notes file. Nothing listens on the network except through Caddy.
- **A systemd service per app**, each with its own user (`DynamicUser=yes` as in `deploy/life-flow-server.service`), so one app can't read another's files and a crash restarts only that app.
- **The same folders for each app:** code in `/srv/<app>`, data in `/var/lib/<app>`, settings and secrets in `/etc/<app>/`.
- **Pinned tools per app.** mise reads each repo's `mise.toml`, and the update scripts copy the app's own Node into `/srv/<app>`, so upgrading Node for one app doesn't touch the others.
- **Docker Compose only when an app needs a database server** such as Postgres or Redis. Bind its ports to `127.0.0.1` too.
- **An update script per app** (`scripts/update-web.sh`, `scripts/update-server.sh`), and one nightly backup that snapshots each app's SQLite files and runs restic over all of `/var/backups`.
