# Self-hosting with Docker

MindAll runs on a Linux desktop at home in Docker containers, so nothing depends on which distribution the desktop runs, which packages it has or what is in its environment. This guide sets up the web app, and the sync and sign-in server next to it.

The layout is built for several apps on one machine:

- **One shared front door.** A single Caddy container (`deploy/frontdoor/`) takes ports 80 and 443, gets each app's HTTPS certificate and passes each request on by host name. Each app gets its own subdomain. No app publishes a port of its own, so two apps can never fight over a port.
- **One Compose project per app.** This repo's `compose.yaml` is the `mindall` project: a `web` container (the static site, served by Caddy) and a `server` container (sync and sign-in). They join the front door's `frontdoor` network under a name only this app uses (`mindall-web`), and talk to each other on their own private network.
- **Each app keeps its own settings and data.** MindAll's secrets are in `server.env` next to `compose.yaml`, and its data is in the `mindall_data` Docker volume. Nothing goes in the desktop's own environment or `/etc`.
- **Updates touch one app.** `./scripts/update-docker.sh` rebuilds and restarts only the `mindall` containers.

The web app needs HTTPS because the app stores link to its privacy page. Your router forwards ports 80 and 443 to the desktop, and the front door's Caddy gets free certificates from Let's Encrypt and renews them by itself. This makes your home IP address public, and the desktop takes traffic straight from the internet, so keep Docker and the images up to date. Some home internet plans don't allow running servers or block these ports, so check yours first.

## 1. Install Docker

Install Docker Engine with the Compose plugin from [Docker's own packages](https://docs.docker.com/engine/install/) for your distribution, rather than the distribution's, so the version is the same everywhere. Then let your user run it and check:

```bash
sudo usermod -aG docker "$USER"   # log out and back in afterwards
docker compose version
```

Docker starts at boot, and every container here restarts by itself unless you stop it.

## 2. Point the domain at home and open the ports (once per desktop)

1. **DNS:** where mindall.app's DNS is managed, add an `A` record for `app` with your home IP address (`curl -4 ifconfig.me` shows it). If your provider gives you IPv6 too, add an `AAAA` record with the desktop's IPv6 address, or leave IPv6 out. If the DNS is on Cloudflare, set the record to "DNS only" (grey cloud).
2. **Router:** forward TCP ports 80 and 443, and UDP port 443, to the desktop. Give the desktop a fixed address on your home network (a DHCP reservation in the router) so the forwarding keeps pointing at it.
3. **If your home IP address changes:** the site goes down until DNS points at the new one. A dynamic DNS updater, such as your router's built-in one or a small container for your DNS provider, keeps it current.

Docker publishes ports past host firewalls like `ufw`, so the front door is reachable as soon as it starts. Nothing else is published.

## 3. Start the front door (once per desktop)

The front door runs straight from this checkout, so a change to its `Caddyfile` shows up in `git diff` like any other change:

```bash
cd deploy/frontdoor
docker compose up -d
```

This creates the `frontdoor` network that every app joins. `Caddyfile` routes `app.mindall.app` to `mindall-web:80`. Caddy asks Let's Encrypt for the certificate the first time someone opens the address, so DNS and the router need to be set up first. `docker compose logs caddy` shows if that fails.

## 4. Start MindAll

In a checkout of this repo:

```bash
cp server/.env.example server.env
chmod 600 server.env
nano server.env              # see docs/sync-and-sign-in.md, step 3
./scripts/update-docker.sh
```

The script builds both images, starts them and shows their state. It builds with the bun and Node versions pinned in `mise.toml` (read by `scripts/tool-versions.sh`), so bumping a version there updates the images on the next run. To try another version without editing it, set it for one run: `BUN_VERSION=1.4.5 ./scripts/update-docker.sh`. The web image is built entirely on bun; the server's dependencies install with bun, but it runs on Node because it stores its data with Node's built-in SQLite. Check from outside your home network, for example on your phone with Wi-Fi off:

```bash
curl https://app.mindall.app/healthz   # ok
```

Sign-in is turned on (`extra.syncEnabled` in `app.json` is `true`), so the web app offers it as soon as this stack is up. The server needs a filled-in `server.env`; [sync-and-sign-in.md](sync-and-sign-in.md) covers the email setup.

## 5. Update, look at logs, back up

From the checkout:

```bash
git pull && ./scripts/update-docker.sh   # rebuild and restart MindAll only
docker compose logs -f server            # the server's log
docker compose ps                        # what's running
sudo ./scripts/backup-docker.sh          # copy the databases to /var/backups/mindall
```

GitHub Actions builds the site and both images on every pull request and push to `main` (`.github/workflows/web.yml` and `docker.yml`), so you can see a build passes before you pull it. Backups are covered in [sync-and-sign-in.md](sync-and-sign-in.md), step 8.

## 6. Keep it up

The site, including the privacy policy page, is only up while the desktop is on and awake. Turn off automatic sleep for that machine, or accept that the site is down when it sleeps.

## 7. Move the privacy policy address

The app stores list the privacy policy at `https://jameslporter.github.io/life-flow/privacy`. Once the new site is live, the policy is at `https://app.mindall.app/privacy`:

1. Check that the new page loads from outside your home network.
2. Change the privacy policy URL in App Store Connect (the app → App Information) and in Google Play Console (Policy → App content → Privacy policy).
3. Then turn off GitHub Pages under the repository's Settings → Pages. Until you do, the old address keeps serving the last build that was published there.

## 8. Reach the sites from your home Wi-Fi

Some routers, Google Nest Wifi among them, refuse a connection from inside the home to the home's own public address. Phones and computers on your Wi-Fi then can't open app.mindall.app (Chrome shows `ERR_CONNECTION_REFUSED`, and the app says to check your connection), while everyone outside your home can. If your router has a "NAT loopback" or "NAT reflection" setting, turning it on is enough. Otherwise, run the small DNS server in `deploy/homedns/`, which answers app.mindall.app with the desktop's home network address and sends every other lookup to public DNS:

```bash
cd deploy/homedns
cp .env.example .env
nano .env                    # LAN_IP: the desktop's fixed address from step 2 (`hostname -I` lists it)
docker compose up -d
```

Then point the router at it. In the Google Home app: **Wi-Fi** → **Settings** → **Advanced networking** → **DNS** → **Custom**, and enter the desktop's address. Leave a secondary server empty if the app allows it: a public one there would let some lookups skip the desktop and get the refused address again.

To check, open `https://app.mindall.app/healthz` on your phone on Wi-Fi. If it still fails, turn the phone's Wi-Fi off and on so it asks for DNS again, and check that Android's **Private DNS** setting isn't set to a provider's hostname, which would skip your home DNS.

Every device in your home now looks up addresses through the desktop, so while the desktop is off or asleep, nothing at home can look up any address, not only MindAll's. Switching the router back to automatic DNS undoes it.

## Adding another app

For each new app on the desktop:

1. Give it a `compose.yaml` with its own `name:`, `restart: unless-stopped`, no `ports:`, named volumes for its data and an env file next to it that Git ignores.
2. Put the one container that answers web requests on the external `frontdoor` network, with an alias no other app uses (for example `otherapp-web`). Keep databases and internal services off that network.
3. Add a site block to `deploy/frontdoor/Caddyfile` in this checkout (the commented example shows the shape), then reload it with `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile` in `deploy/frontdoor`. The front door's Compose project is named `frontdoor`, so it stays separate from the `mindall` containers, and `update-docker.sh` never restarts it.
4. Add a DNS record for the app's hostname with your home IP address. Caddy gets its certificate on the first visit. If you run the home DNS server from step 8, add the hostname to `deploy/homedns/Corefile` too and run `docker compose restart` in `deploy/homedns`.
5. Back up its volumes the same way, with one restic repository for the whole desktop.

## Things to know

- **No bare-metal setup.** Docker is the only supported way to run MindAll. The earlier setup with Caddy and a systemd service on the desktop itself has been removed.
- **Any number of tabs.** Every open tab saves to the same IndexedDB database, and the tabs pass each other their edits as they happen, so they stay in step. Signing in or out in one tab reloads the others.
- **Data belongs to the site.** The browser keeps the data per site address, so tasks saved on the old GitHub Pages address don't appear on the new one.
- **Old data.** On first launch the app still imports the v1 data (from before TinyBase) if that browser has it for this site.
- **Serving under a path.** The site is served from the root of its address. To serve it under a path instead, set `experiments.baseUrl` in `app.json` and change `deploy/web.Caddyfile` to match.
