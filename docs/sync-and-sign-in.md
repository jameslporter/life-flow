# Sync and sign-in

Signing in is optional. Someone who signs in gets the same task list on every phone and browser they sign in on. Sign-in is by email: the app asks for an address, the server emails a link, and tapping the link signs that device in. There are no passwords.

Everything runs on the Linux desktop that already serves the web app:

- **`server/`** is one small Node process. It runs [Better Auth](https://www.better-auth.com) (open source, MIT) with its magic-link plugin for sign-in, and TinyBase's WebSocket sync server for the task lists. It keeps two SQLite files: `auth.db` (accounts and sessions) and `sync.db` (everyone's lists).
- **Caddy** serves the web app as before and passes `/api/*`, `/sync/*` and the two files under `/.well-known/` to the server on `127.0.0.1:8048`. The web app, the sign-in API and sync share one address, so there is no cross-site setup.
- **An email sending service** delivers the sign-in emails, through its SMTP details.

Until `extra.serverUrl` in `app.json` is a real address, the app hides sign-in everywhere and works as before.

## 1. Pick the address

The app, the emails and the links that open the app all use one HTTPS address, for example `https://life-flow.yourdomain.com`. A domain on Cloudflare with Cloudflare Tunnel is the simplest choice (see [Running several apps on the desktop](#running-several-apps-on-the-desktop)). Tailscale Funnel's `https://<machine>.<tailnet>.ts.net` address also works.

Put it in four places:

| Where | Setting |
|---|---|
| `app.json` | `expo.extra.serverUrl`: `https://life-flow.yourdomain.com` |
| `app.json` | `expo.ios.associatedDomains`: `applinks:life-flow.yourdomain.com` |
| `app.json` | `expo.android.intentFilters[0].data[0].host`: `life-flow.yourdomain.com` |
| `/etc/life-flow/server.env` | `PUBLIC_URL=https://life-flow.yourdomain.com` |

The `app.json` changes only reach the phones in a new store build (step 6).

## 2. Choose an email service

Any service with SMTP works; the server only needs `SMTP_URL` and `MAIL_FROM`. Each one asks you to add a few DNS records (SPF and DKIM) to the domain you send from, so that sign-in emails don't land in spam.

| Service | Free | Paid from | Notes |
|---|---|---|---|
| **Resend** (recommended) | 3,000 a month, 100 a day | $20/month for 50,000 | Quick to set up, SMTP on the free plan. |
| Postmark | 100 a month | $15/month for 10,000 | Known for fast, reliable delivery of this kind of email. |
| Amazon SES | Covered by new AWS account credits | About $0.10 per 1,000 | Cheapest at volume. You must ask AWS to lift the sending limits first, and the setup is more work. |
| Brevo | 300 a day | $9/month | A marketing-email company with a transactional SMTP service. |

Prices are from each service's pricing page on December 11, 2026. Each sign-in is one email, so the free plans cover a lot of sign-ins. Start on Resend's free plan; switching later is only a change to `SMTP_URL` and `MAIL_FROM`.

`server/.env.example` shows the `SMTP_URL` for Resend, Postmark and SES. Characters such as `/ + =` in an API key must be URL-encoded (`%2F %2B %3D`).

## 3. Install the server

On the desktop, in the checkout of this repo (with mise, or Node 22.18 or newer and bun):

```bash
# Settings and secrets, readable only by root. systemd reads the file before starting the server.
sudo mkdir -p /etc/life-flow
sudo install -m 600 server/.env.example /etc/life-flow/server.env
sudoedit /etc/life-flow/server.env      # PUBLIC_URL, BETTER_AUTH_SECRET, SMTP_URL, MAIL_FROM, ...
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
curl https://life-flow.yourdomain.com/healthz                      # ok
curl https://life-flow.yourdomain.com/.well-known/assetlinks.json  # [] until step 5
```

To update later: `git pull`, then `./scripts/update-server.sh` (it restarts the service) and `./scripts/update-web.sh`.

## 4. Try it on the web

Open the web app, tap **Sign in to sync your tasks across your devices**, enter your email and open the link from the email. The link opens `/auth/verify` on the site, which signs that browser in. The tasks that were already in that browser are added to the account.

To test on your own machine without sending email, set `MAIL_TRANSPORT=log` and the server prints each link to its log instead.

## 5. Links that open the app

On a phone, the link in the email should open the app rather than the browser. That needs two values in `server.env`, which the server publishes under `/.well-known/`:

- **`APPLE_TEAM_ID`**: in your Apple Developer account, Membership details.
- **`ANDROID_CERT_SHA256`**: the app signing key's SHA-256 fingerprint, in Google Play Console under Test and release → App integrity → App signing. Builds installed outside the Play Store are signed with the upload key instead; `bunx eas-cli credentials -p android` shows it. Put both in, separated by a comma.

Restart the server after changing them (`sudo systemctl restart life-flow-server`).

iOS also needs the Associated Domains capability on the app id. EAS Build turns it on for you when it sees `associatedDomains` in `app.json`.

## 6. Ship a new store build

The phones need a new store build for any of this: the new native modules (`expo-secure-store`, `expo-network`), the associated domains and the Android link handling are native changes that an EAS Update can't deliver. Run the production builds as usual, after step 1 and step 5.

Until a phone has the new build, sign-in links open in the browser and sign in the web app there instead.

## 7. Update the store listings

The app now collects an email address and stores tasks on your server for people who sign in. Before the new build goes out:

- **Privacy policy:** `src/app/privacy.tsx` is updated in this change. Its effective date should match the day the new version goes live, and it promises that server backups are gone within 30 days, so keep backups for at most that long (step 8), or change the wording.
- **App Store Connect, App Privacy:** add Contact Info → Email Address and User Content → Other User Content, both used for App Functionality and linked to the user, not used for tracking.
- **Google Play, Data safety:** add Personal info → Email address and App activity → Other user-generated content, collected for App functionality, optional, encrypted in transit, and deletable on request.
- **Google Play, account deletion:** Play asks for a web address where people can delete their account. `https://life-flow.yourdomain.com/account` works: sign in there and tap Delete account.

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

- **One way in.** One Cloudflare Tunnel and one Caddy for every app. Each app gets its own hostname (`life-flow.yourdomain.com`, `other.yourdomain.com`); the tunnel sends every hostname to Caddy, and Caddy picks the app by hostname. Nothing is opened on the router.
- **A port range per app, on 127.0.0.1 only.** Life flow uses 8040–8049 (Caddy's web block on 8080 is the tunnel's entry point). Give the next app 8050–8059, and keep a list in a notes file. Nothing listens on the network except through Caddy.
- **A systemd service per app**, each with its own user (`DynamicUser=yes` as in `deploy/life-flow-server.service`), so one app can't read another's files and a crash restarts only that app.
- **The same folders for each app:** code in `/srv/<app>`, data in `/var/lib/<app>`, settings and secrets in `/etc/<app>/`.
- **Pinned tools per app.** mise reads each repo's `mise.toml`, and the update scripts copy the app's own Node into `/srv/<app>`, so upgrading Node for one app doesn't touch the others.
- **Docker Compose only when an app needs a database server** such as Postgres or Redis. Bind its ports to `127.0.0.1` too.
- **An update script per app** (`scripts/update-web.sh`, `scripts/update-server.sh`), and one nightly backup that snapshots each app's SQLite files and runs restic over all of `/var/backups`.
