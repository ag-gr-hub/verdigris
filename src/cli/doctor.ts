import { accessSync, constants, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { duplicateIds } from '../core/store.ts';

export function checkStore(root: string) {
  const checks = { exists: false, readable: false, index: false, ids: false };
  try {
    checks.exists = statSync(root).isDirectory();
    if (!checks.exists) return checks;
    accessSync(root, constants.R_OK | constants.X_OK);
    readdirSync(root);
    checks.readable = true;
    checks.ids = uniqueIds(root);
    const db = new DatabaseSync(join(root, '.index.db'), { readOnly: true });
    try {
      db.prepare('SELECT rowid FROM entries LIMIT 1').get();
      checks.index = true;
    } finally { db.close(); }
  } catch { /* Failed and dependent checks stay false. */ }
  return checks;
}

// No finding or task ID written twice in one file.
function uniqueIds(root: string): boolean {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    for (const file of ['FINDINGS.md', 'tasks.md']) {
      let text: string;
      try { text = readFileSync(join(root, entry.name, file), 'utf8'); } catch { continue; }
      if (duplicateIds(text).length) return false;
    }
  }
  return true;
}
