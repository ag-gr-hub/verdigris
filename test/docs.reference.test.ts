// The generated parts of the docs (CLI, MCP tools, settings, web API, agents, age
// weights, relevance and the store example) match what the generator writes now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

test('the generated reference is up to date', () => {
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(import.meta.dirname, '../scripts/gen-reference.mjs'), '--check'],
    { encoding: 'utf8', timeout: 240_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
