import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function checkStore(root: string) {
  const checks = { exists: false, readable: false, index: false };
  try {
    checks.exists = statSync(root).isDirectory();
    if (!checks.exists) return checks;
    accessSync(root, constants.R_OK | constants.X_OK);
    readdirSync(root);
    checks.readable = true;
    const db = new DatabaseSync(join(root, '.index.db'), { readOnly: true });
    try {
      db.prepare('SELECT rowid FROM entries LIMIT 1').get();
      checks.index = true;
    } finally { db.close(); }
  } catch { /* Failed and dependent checks stay false. */ }
  return checks;
}
