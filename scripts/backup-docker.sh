#!/usr/bin/env bash
# Copies MindAll's databases out of its Docker volume, consistently, while it runs:
#   ./scripts/backup-docker.sh                       # to /var/backups/mindall
#   ./scripts/backup-docker.sh /some/other/folder
# Run it nightly (cron or a systemd timer), then back up that folder off the machine,
# for example with restic keeping 30 days. See docs/sync-and-sign-in.md.
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-/var/backups/mindall}"

docker compose exec -T server node src/backup.ts /data/backup
mkdir -p "$target"
docker compose cp server:/data/backup/auth.db "$target/auth.db"
docker compose cp server:/data/backup/sync.db "$target/sync.db"
chmod 600 "$target"/*.db
echo "MindAll backup written to $target"
