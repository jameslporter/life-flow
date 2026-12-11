# Self-hosting with Docker

Life flow runs on a Linux desktop at home in Docker containers, so nothing depends on which distribution the desktop runs, which packages it has or what is in its environment. This guide sets up the web app, and the sync and sign-in server next to it.

The layout is built for several apps on one machine:

- **One shared front door.** A single Caddy container and a single Cloudflare Tunnel (`deploy/frontdoor/`) receive every request and pass it on by host name. Each app gets its own subdomain. No app publishes a port on the desktop, so two apps can never fight over port 8080.
- **One Compose project per app.** This repo's `compose.yaml` is the `mindall` project: a `web` container (the static site, served by Caddy) and a `server` container (sync and sign-in). They join the front door's `frontdoor` network under a name only this app uses (`mindall-web`), and talk to each other on their own private network.
- **Each app keeps its own settings and data.** MindAll's secrets are in `server.env` next to `compose.yaml`, and its data is in the `mindall_data` Docker volume. Nothing goes in the desktop's own environment, `/etc` or `/srv`.
- **Updates touch one app.** `./scripts/update-docker.sh` rebuilds and restarts only the `mindall` containers.

The web app needs HTTPS because the app stores link to its privacy page. Cloudflare provides it at the edge, and the tunnel brings requests home without opening a port on your router or exposing your home IP address.

## 1. Install Docker

Install Docker Engine with the Compose plugin from [Docker's own packages](https://docs.docker.com/engine/install/) for your distribution, rather than the distribution's, so the version is the same everywhere. Then let your user run it and check:

```bash
sudo usermod -aG docker "$USER"   # log out and back in afterwards
docker compose version
```

Docker starts at boot, and every container here restarts by itself unless you stop it.

## 2. Set up the front door (once per desktop)

The front door belongs to the desktop, not to MindAll, so copy it out of this repo to a folder of its own:

```bash
sudo mkdir -p /srv/frontdoor
sudo chown "$USER" /srv/frontdoor
cp deploy/frontdoor/compose.yaml deploy/frontdoor/Caddyfile deploy/frontdoor/.env.example /srv/frontdoor/
cd /srv/frontdoor
cp .env.example .env
chmod 600 .env
```

Then make the tunnel:

1. Move the domain's DNS to Cloudflare (a free account works).
2. In the Cloudflare dashboard, go to Zero Trust → Networks → Tunnels, create a tunnel of type Cloudflared, and copy its token into `TUNNEL_TOKEN` in `.env`.
3. Under the tunnel's Public Hostnames, add `app.mindall.app` with the service `http://caddy:80`.

Start it:

```bash
docker compose up -d
```

This creates the `frontdoor` network that every app joins. `Caddyfile` routes `app.mindall.app` to `mindall-web:80`.

## 3. Start MindAll

In a checkout of this repo:

```bash
cp server/.env.example server.env
chmod 600 server.env
nano server.env              # see docs/sync-and-sign-in.md, step 3
./scripts/update-docker.sh
```

The script builds both images, starts them and shows their state. Check from outside your home network, for example on your phone with Wi-Fi off:

```bash
curl https://app.mindall.app/healthz   # ok
```

Until `extra.syncEnabled` in `app.json` is `true`, sign-in stays hidden and only the web app is in use. The server still runs and needs a filled-in `server.env`; [sync-and-sign-in.md](sync-and-sign-in.md) covers the email setup and turning sign-in on.

## 4. Update, look at logs, back up

From the checkout:

```bash
git pull && ./scripts/update-docker.sh   # rebuild and restart MindAll only
docker compose logs -f server            # the server's log
docker compose ps                        # what's running
sudo ./scripts/backup-docker.sh          # copy the databases to /var/backups/mindall
```

GitHub Actions builds the site and both images on every pull request and push to `main` (`.github/workflows/web.yml` and `docker.yml`), so you can see a build passes before you pull it. Backups are covered in [sync-and-sign-in.md](sync-and-sign-in.md), step 8.

## 5. Keep it up

The site, including the privacy policy page, is only up while the desktop is on and awake. Turn off automatic sleep for that machine, or accept that the site is down when it sleeps.

## 6. Move the privacy policy address

The app stores list the privacy policy at `https://jameslporter.github.io/life-flow/privacy`. Once the new site is live, the policy is at `https://app.mindall.app/privacy`:

1. Check that the new page loads from outside your home network.
2. Change the privacy policy URL in App Store Connect (the app → App Information) and in Google Play Console (Policy → App content → Privacy policy).
3. Then turn off GitHub Pages under the repository's Settings → Pages. Until you do, the old address keeps serving the last build that was published there.

## Adding another app

For each new app on the desktop:

1. Give it a `compose.yaml` with its own `name:`, `restart: unless-stopped`, no `ports:`, named volumes for its data and an env file next to it that Git ignores.
2. Put the one container that answers web requests on the external `frontdoor` network, with an alias no other app uses (for example `otherapp-web`). Keep databases and internal services off that network.
3. Add a site block to `/srv/frontdoor/Caddyfile` (the commented example shows the shape), then reload it with `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile` in `/srv/frontdoor`.
4. Add the app's hostname to the tunnel's Public Hostnames with the service `http://caddy:80`.
5. Back up its volumes the same way, with one restic repository for the whole desktop.

## Things to know

- **No bare-metal setup.** Docker is the only supported way to run MindAll. The earlier setup with Caddy and a systemd service on the desktop itself has been removed.
- **Any number of tabs.** Every open tab saves to the same IndexedDB database, and the tabs pass each other their edits as they happen, so they stay in step. Signing in or out in one tab reloads the others.
- **Data belongs to the site.** The browser keeps the data per site address, so tasks saved on the old GitHub Pages address don't appear on the new one.
- **Old data.** On first launch the app still imports the v1 data (from before TinyBase) if that browser has it for this site.
- **Serving under a path.** The site is served from the root of its address. To serve it under a path instead, set `experiments.baseUrl` in `app.json` and change `deploy/web.Caddyfile` to match.
