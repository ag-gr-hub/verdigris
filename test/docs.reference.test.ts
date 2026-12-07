// The generated parts of the docs (CLI, MCP tools, settings, web API, agents, age
// weights, relevance and the store example) match what the generator writes now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

test('the generated reference is up to date', () => {
  // Simulate a different day on a host across the international date line.
  // NODE_OPTIONS also reaches children unless their sandbox isolates its clock.
  const clock = "import { mock } from 'node:test'; mock.timers.enable({ apis: ['Date'], now: Date.UTC(2031, 5, 2, 23, 59) });";
  const env = { ...process.env, TZ: 'Pacific/Kiritimati', LC_ALL: 'C', NODE_OPTIONS: '--import=data:text/javascript;base64,' + Buffer.from(clock).toString('base64') };
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(import.meta.dirname, '../scripts/gen-reference.mjs'), '--check'],
    { env, encoding: 'utf8', timeout: 240_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
