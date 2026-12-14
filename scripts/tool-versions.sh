#!/usr/bin/env bash
# Prints the bun and Node versions pinned in mise.toml as shell assignments, so the
# Docker images build with the same versions as development:
#
#   eval "$(./scripts/tool-versions.sh)"    # sets and exports BUN_VERSION and NODE_VERSION
#
# A version already set in the environment wins, so BUN_VERSION=1.4.5 overrides mise.toml.
set -euo pipefail
mise_toml="$(dirname "$0")/../mise.toml"

pinned() {
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$mise_toml" | head -n 1
}

bun_version="${BUN_VERSION:-$(pinned bun)}"
node_version="${NODE_VERSION:-$(pinned node)}"
if [ -z "$bun_version" ] || [ -z "$node_version" ]; then
  echo "Couldn't read the bun and node versions from mise.toml." >&2
  exit 1
fi
echo "export BUN_VERSION=$bun_version NODE_VERSION=$node_version"
