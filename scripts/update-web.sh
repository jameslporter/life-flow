#!/usr/bin/env bash
# Builds the web app from this checkout and copies it into the folder Caddy serves.
# Run it on the machine that serves the site, after `git pull`:
#   ./scripts/update-web.sh              # copies to /srv/life-flow
#   ./scripts/update-web.sh /other/dir
set -euo pipefail

target="${1:-/srv/life-flow}"
cd "$(dirname "$0")/.."

bun install --frozen-lockfile
rm -rf ./dist
bunx expo export --platform web

mkdir -p "$target"
# Bundles and assets first, HTML last, so a page never points at a bundle that isn't
# there yet. Nothing is deleted: old hashed bundles stay, so open pages keep working.
cp -R ./dist/_expo ./dist/assets "$target/"
cp -R ./dist/. "$target/"
echo "Life flow web app updated in $target"
