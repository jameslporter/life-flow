# Self-hosting the web app

The web version of Life flow is a static site: `bun run export:web` writes it to `dist/`, and Caddy serves those files. This guide sets it up on a Linux desktop at home.

The site needs two things from the server:

1. **HTTPS.** The app stores link to the privacy policy page, so it has to be reachable from the internet, and a public site should be on HTTPS. The app keeps tasks in the browser's IndexedDB, which also works over plain `http://`, so a local test without HTTPS is fine.
2. **Routing that matches the export.** Expo Router writes one HTML file per route (`tasks.html`, `privacy.html`, `task/new.html`), one shared page for every task id (`task/[id].html`) and `+not-found.html` for anything else.

[`deploy/Caddyfile.example`](../deploy/Caddyfile.example) does both, plus compression and long caching for the hashed bundles. No special headers are needed.

## 1. Install Caddy and put the site in place

Install Caddy from your distribution (`sudo apt install caddy` on Debian or Ubuntu, `sudo dnf install caddy` on Fedora). The package runs it as a systemd service that reads `/etc/caddy/Caddyfile`.

Then, in a checkout of this repo (with bun installed; `mise.toml` and `.tool-versions` pin the version):

```bash
sudo mkdir -p /srv/life-flow
sudo chown "$USER" /srv/life-flow
./scripts/update-web.sh
```

`scripts/update-web.sh` builds the site and copies it into `/srv/life-flow`. To update later, run `git pull` and the script again. GitHub Actions also builds the site on every pull request and push to `main` (`.github/workflows/web.yml`) and keeps it as a downloadable `life-flow-web` artifact, so you can see a build passes before you pull it.

## 2. Get HTTPS

A home connection usually has no fixed address, and some providers block incoming ports. There are two ways round that. The privacy policy page has to be reachable from the internet, because the app stores link to it.

**Option A: a tunnel (recommended for a home machine).** A tunnel gives the site a public HTTPS address and forwards requests to Caddy on your desktop. Nothing is opened on your router and your home IP address stays hidden. Use the `http://:8080` block in the Caddy example, which only listens on the desktop itself.

- *Cloudflare Tunnel:* needs a domain whose DNS is on Cloudflare (a free account works). Install `cloudflared`, create a tunnel, and route a hostname such as `life-flow.yourdomain.com` to `http://localhost:8080`.
- *Tailscale Funnel:* needs no domain. With Tailscale on the desktop, `tailscale funnel --bg 8080` publishes the site at `https://<machine>.<tailnet>.ts.net`. Use `tailscale serve` instead if only your own devices should reach it, but then the store listings can't link to the privacy page there.

**Option B: your own domain pointed at home.** Point a domain or subdomain at your home IP address (with a dynamic DNS service if it changes), forward ports 80 and 443 on your router to the desktop, and use the domain site block in the Caddy example. Caddy gets and renews the certificate itself. This exposes your home IP and needs those ports open.

After editing `/etc/caddy/Caddyfile`, check and load it:

```bash
caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

The site is served from the root of its address. To serve it under a path instead, set `experiments.baseUrl` in `app.json` to that path and put the Caddy rules inside a `handle_path` block for it.

## 3. Keep it up

The site, including the privacy policy page, is only up while the desktop is on and awake. Turn off automatic sleep for that machine, or accept that the site is down when it sleeps.

## 4. Move the privacy policy address

The app stores list the privacy policy at `https://jameslporter.github.io/life-flow/privacy`. Once the new site is live, the policy is at `https://<your address>/privacy`:

1. Check that the new page loads from outside your home network, for example on your phone with Wi-Fi off.
2. Change the privacy policy URL in App Store Connect (the app → App Information) and in Google Play Console (Policy → App content → Privacy policy).
3. Then turn off GitHub Pages under the repository's Settings → Pages. Until you do, the old address keeps serving the last build that was published there.

## Things to know

- **Any number of tabs.** Every open tab saves to the same IndexedDB database, and the tabs pass each other their edits as they happen, so they stay in step. Signing in or out in one tab reloads the others.
- **Data belongs to the site.** The browser keeps the data per site address, so tasks saved on the old GitHub Pages address don't appear on the new one.
- **Old data.** On first launch the app still imports the v1 data (from before TinyBase) if that browser has it for this site.

## Sync and sign-in

People can sign in by email to sync their tasks between devices. That runs as a second process on the same desktop, behind the same Caddy and address: see [sync-and-sign-in.md](sync-and-sign-in.md). It also covers running several apps on the desktop side by side.

Until `extra.serverUrl` in `app.json` is set to the real address, sign-in stays hidden and the web app only needs the static files above.
