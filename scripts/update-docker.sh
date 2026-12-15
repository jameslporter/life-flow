#!/usr/bin/env bash
# Rebuilds and restarts MindAll's containers (web app and sync server) from this
# checkout, leaving every other app on the machine alone. Run it after `git pull`.
# See docs/sync-and-sign-in.md.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker network inspect frontdoor >/dev/null 2>&1; then
  echo "The shared frontdoor network doesn't exist yet. Start the front door first (deploy/frontdoor)." >&2
  exit 1
fi
if [ ! -f server.env ]; then
  echo "server.env is missing. Copy server/.env.example to server.env and fill it in." >&2
  exit 1
fi

# The bun and Node versions pinned in mise.toml, unless already set.
eval "$(./scripts/tool-versions.sh)"
echo "Building with bun $BUN_VERSION and Node $NODE_VERSION"

docker compose build --pull
docker compose up -d --remove-orphans
docker image prune -f --filter "label=com.docker.compose.project=mindall" >/dev/null
docker compose ps
