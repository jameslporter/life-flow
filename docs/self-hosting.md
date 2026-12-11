# Self-hosting the web app

The web version of Life flow is a static site: `bun run export:web` writes it to `dist/`, and any web server can serve those files. It needs three things from the server.

1. **HTTPS.** The browser only gives the app its private file system (OPFS), where expo-sqlite keeps the database, on a secure page. Over plain `http://` the app falls back to localStorage.
2. **Two headers on every response**, so the page is cross-origin isolated:
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
3. **Routing that matches the export.** Expo Router writes one HTML file per route (`tasks.html`, `privacy.html`, `task/new.html`), one shared page for every task id (`task/[id].html`) and `+not-found.html` for anything else.

[`deploy/Caddyfile.example`](../deploy/Caddyfile.example) does all three, plus compression and long caching for the hashed bundles. Copy its block into your Caddy config and replace the domain and folder.

The site is served from the root of its domain (`https://life-flow.example.com/`). To serve it under a path instead, set `experiments.baseUrl` in `app.json` to that path and put the Caddy rules inside a `handle_path` block for it.

## Why the headers

expo-sqlite runs SQLite as WebAssembly in a web worker. Its synchronous calls use `SharedArrayBuffer`, which browsers only allow on a cross-origin isolated page. The app itself only uses async calls, which don't need it, but the headers keep the sync ones available and match what the dev server sends (`metro.config.js`).

`require-corp` blocks any image, script or font loaded from another site unless that site allows it. The app loads nothing from other sites, so nothing is blocked. Keep it that way, or switch to `credentialless` (not supported by Safari).

## Things to know

- **One tab at a time.** The database file is held by one tab. A second tab shows "Your tasks couldn't be opened" until the first one is closed.
- **Data belongs to the site.** The browser keeps the data per site, so tasks saved on the old GitHub Pages address don't appear on the new one.
- **Old data.** On first launch the app still imports the v1 data (from before TinyBase) if that browser has it for this site.

## Deploying

Build and copy by hand:

```bash
bun install
bun run export:web
rsync -rlz --exclude='*.html' dist/ you@your-server:/srv/life-flow/
rsync -rlz dist/ you@your-server:/srv/life-flow/
```

Copying the bundles first and the HTML last means a visitor never gets a page whose bundle isn't there yet. Old bundles stay on the server, so pages already open keep working; clear them out now and then if you like.

Or let GitHub Actions do it: `.github/workflows/web.yml` builds the site on every pull request and push to `main`, and keeps `dist/` as a downloadable artifact on the run. Once you add the `WEB_DEPLOY_*` settings listed at the top of that file, pushes to `main` also copy the build to your server the same way. Use an SSH key made just for this, for a user that can only write to the web folder.

## Privacy policy address

The app stores list the privacy policy at `https://jameslporter.github.io/life-flow/privacy`. Once the new site is live, the policy is at `https://<your domain>/privacy`:

1. Check that the new page loads.
2. Change the privacy policy URL in App Store Connect (the app → App Information) and in Google Play Console (Policy → App content → Privacy policy).
3. Then turn off GitHub Pages under the repository's Settings → Pages. Until you do, the old address keeps serving the last build that was published there.

## Sync (phase 2, not built yet)

TinyBase's WebSocket sync server (`createWsServer` from `tinybase/synchronizers/synchronizer-ws-server`, with the `ws` package) runs on Node as a long-running process, so it can live on the same machine. The commented `/sync/*` block in the Caddy example shows where it would go: same domain, so the app connects to `wss://<your domain>/sync/<list id>` with no cross-origin setup.
