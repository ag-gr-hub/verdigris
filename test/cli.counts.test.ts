// Counts in CLI output agree with their number: "1 task", "2 tasks".
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { plural } from '../src/cli/style.ts';
import { describeMaintenance } from '../src/cli/maintain.ts';
import { envValue } from '../src/core/env.ts';

const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const work = realpathSync(mkdtempSync(join(tmpdir(), 'vg-counts-')));
after(() => rmSync(work, { recursive: true, force: true }));
const home = join(work, 'home');
mkdirSync(home);
const env = { ...process.env, HOME: home, USERPROFILE: home, VERDIGRIS_HOME: join(work, 'store'), NODE_NO_WARNINGS: '1', NO_COLOR: '1' };
function vg(...args: string[]): string {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', main, ...args], { cwd: work, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('plural picks the form from the count', () => {
  assert.equal(plural(0, 'task'), '0 tasks');
  assert.equal(plural(1, 'task'), '1 task');
  assert.equal(plural(2, 'open task'), '2 open tasks');
  assert.equal(plural(1, 'entry', 'entries'), '1 entry');
  assert.equal(plural(3, 'entry', 'entries'), '3 entries');
});

test('blank environment values count as unset', () => {
  assert.equal(envValue('X', {}), undefined);
  assert.equal(envValue('X', { X: '' }), undefined);
  assert.equal(envValue('X', { X: ' \t\n' }), undefined);
  assert.equal(envValue('X', { X: '/data/store' }), '/data/store');
});

test('import, trash and maintenance messages use the singular for one', () => {
  vg('add-finding', 'ledger', 'Invoices are numbered per year');
  vg('tasks', 'add', 'ledger', 'Check the year rollover');
  const file = join(work, 'ledger.json');
  vg('project', 'export', 'ledger', '--out', file);
  assert.equal(vg('project', 'import', file, '--as', 'ledger-copy'), 'Imported 1 finding and 1 task into ledger-copy.');

  vg('add-finding', 'ledger', 'Refunds post within a day');
  vg('add-finding', 'ledger', 'Credit notes need a reason');
  vg('tasks', 'add', 'ledger', 'Review refund timing');
  vg('project', 'export', 'ledger', '--out', file);
  assert.equal(vg('project', 'import', file, '--as', 'ledger-two'), 'Imported 3 findings and 2 tasks into ledger-two.');

  vg('project', 'delete', 'ledger-copy', '--yes');
  assert.match(vg('status'), /^1 item in the trash$/m);
  vg('project', 'delete', 'ledger-two', '--yes');
  assert.match(vg('status'), /^2 items in the trash$/m);
  assert.equal(vg('trash', 'empty', '--yes'), 'Deleted 2 items for good.');
  assert.equal(vg('prune'), 'Removed 0 trash items and 0 ended sessions.');

  const one = describeMaintenance({ applied: false, archive: [], expire: [], prune: { trash: [{}], sessions: [{}] } } as never);
  assert.match(one, /Would delete 1 trash item and 1 ended session past/);
});
