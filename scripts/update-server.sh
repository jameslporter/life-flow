#!/usr/bin/env bash
# Puts the sync and sign-in server from this checkout into the folder the systemd
# service runs from, then restarts it. Run it on the machine that hosts Life flow,
# after `git pull`:
#   ./scripts/update-server.sh                     # installs to /srv/life-flow-server
#   ./scripts/update-server.sh /other/dir
# See docs/sync-and-sign-in.md.
set -euo pipefail

target="${1:-/srv/life-flow-server}"
cd "$(dirname "$0")/../server"

# The Node this checkout pins (mise.toml), copied in so the service doesn't depend on
# anything in your home folder.
node_bin="$(mise which node 2>/dev/null || command -v node)"
"$node_bin" -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a<22||(a===22&&b<18)) { console.error("Node 22.18 or newer is needed, found "+process.version); process.exit(1) }'

bun install --frozen-lockfile
bun run typecheck

staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
cp -R package.json bun.lock src "$staging/"
(cd "$staging" && bun install --frozen-lockfile --production)
mkdir -p "$staging/bin"
cp "$node_bin" "$staging/bin/node"

sudo mkdir -p "$target"
sudo rsync -a --delete "$staging/" "$target/"
sudo chown -R root:root "$target"
sudo chmod -R u=rwX,go=rX "$target"

if systemctl is-enabled --quiet life-flow-server 2>/dev/null; then
  sudo systemctl restart life-flow-server
  sleep 2
  systemctl --no-pager --lines=5 status life-flow-server
else
  echo "Installed in $target. Set up the service with docs/sync-and-sign-in.md."
fi
