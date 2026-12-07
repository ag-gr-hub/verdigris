import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// The brand audit: viewer, CLI and guide colours all come from the brand tokens, and
// the generated guide tables are current.
test('brand audit finds no unmapped colours and current specimens', () => {
  const r = spawnSync(process.execPath, [resolve(import.meta.dirname, '../docs/brand/check.mjs')], { encoding: 'utf8' });
  assert.equal(r.stderr, '');
  assert.match(r.stdout, /^0 distinct discrepancies;/);
  assert.equal(r.status, 0);
});
