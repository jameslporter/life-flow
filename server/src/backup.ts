/**
 * Copies auth.db and sync.db into a backup folder while the server keeps running, using
 * SQLite's own online backup so each copy is consistent. Usage:
 *   node src/backup.ts [folder]     # default: <DATA_DIR>/backup
 * With Docker: docker compose exec server node src/backup.ts (see docs/sync-and-sign-in.md).
 */
import { mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR?.trim() || './data';
const target = resolve(process.argv[2] ?? join(dataDir, 'backup'));
mkdirSync(target, { recursive: true });

for (const name of ['auth.db', 'sync.db']) {
  const source = new DatabaseSync(join(dataDir, name), { readOnly: true });
  const temp = join(target, `${name}.partial`);
  try {
    await backup(source, temp);
    renameSync(temp, join(target, name));
  } finally {
    source.close();
  }
  console.log(`[backup] ${name} -> ${join(target, name)}`);
}
