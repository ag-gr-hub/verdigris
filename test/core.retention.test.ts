import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

// A store whose clock can be moved forward.
function clockStore(start: string) {
  const root = mkdtempSync(join(tmpdir(), 'vg-retain-'));
  let now = new Date(start);
  const store = openStore(root, { now: () => now });
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, root, advance: (days: number) => { now = new Date(now.getTime() + days * 86_400_000); } };
}

test('maintenance is off by default and only prunes past the retention window', () => {
  const { store, advance } = clockStore('2026-01-10T12:00:00Z');
  store.addProject('quiet');
  const old = store.addFinding('quiet', 'Old idea');
  const next = store.addFinding('quiet', 'New idea');
  store.supersede('quiet', old.id, next.id);
  const removed = store.addTask('quiet', 'Throw away');
  store.removeTask('quiet', removed.id);
  advance(400);
  const plan = store.maintain();
  assert.deepEqual(plan.archive, []);
  assert.deepEqual(plan.expire, []);
  assert.equal(plan.prune.trash.length, 1);
  assert.equal(plan.applied, false);
  assert.equal(store.listTrash().length, 1, 'a preview changes nothing');
});

test('withdrawn findings expire from the day they changed, into the trash, and pinned ones stay', () => {
  const { store, root, advance } = clockStore('2026-01-10T12:00:00Z');
  store.setConfig('retention.expireAfterDays', 90);
  store.addProject('app');
  const a = store.addFinding('app', 'Use floats for money');
  const b = store.addFinding('app', 'Use integer cents');
  const c = store.addFinding('app', 'Cache everything');
  const keep = store.addFinding('app', 'Pinned but withdrawn');
  advance(60);
  store.supersede('app', a.id, b.id);
  store.retract('app', c.id, 'Caused stale reads');
  store.retract('app', keep.id, 'Superseded by policy');
  store.setPinned('app', keep.id, true);
  assert.match(readFileSync(join(root, 'app', 'FINDINGS.md'), 'utf8'), /changed:2026-03-11/);
  advance(60);
  assert.deepEqual(store.maintain().expire, [], 'only 60 days since they changed');
  advance(30);
  const plan = store.maintain({ apply: true });
  assert.deepEqual(plan.expire.map((e) => [e.id, e.status, e.since]).sort(), [[a.id, 'superseded', '2026-03-11'], [c.id, 'retracted', '2026-03-11']].sort());
  assert.deepEqual(store.getFindings('app').map((f) => f.id).sort(), [b.id, keep.id].sort());
  const trash = store.listTrash();
  assert.equal(trash.length, 2);
  store.restoreTrash(trash[0]!.id);
  assert.equal(store.getFindings('app').length, 3, 'expired findings can be restored');
});

test('reinstating clears the change date', () => {
  const { store, root } = clockStore('2026-01-10T12:00:00Z');
  store.addProject('app');
  const f = store.addFinding('app', 'Maybe wrong');
  store.retract('app', f.id, 'Wrong');
  store.reinstate('app', f.id);
  assert.doesNotMatch(readFileSync(join(root, 'app', 'FINDINGS.md'), 'utf8'), /changed:/);
});

test('quiet projects are archived after the configured days of no activity', () => {
  const { store, advance } = clockStore('2026-01-10T12:00:00Z');
  store.setConfig('retention.archiveAfterDays', 180);
  store.addProject('old');
  store.addFinding('old', 'Something from January');
  store.addProject('busy');
  store.addFinding('busy', 'Something from January too');
  store.addProject('empty');
  advance(170);
  const t = store.addTask('busy', 'Recent work');
  advance(20);
  const preview = store.maintain();
  assert.deepEqual(preview.archive, [{ project: 'old', lastActivity: '2026-01-10' }]);
  assert.ok(store.listProjects().includes('old'));
  store.completeTask('busy', t.id);
  const done = store.maintain({ apply: true });
  assert.deepEqual(done.archive.map((a) => a.project), ['old']);
  assert.ok(!store.listProjects().includes('old'));
  assert.ok(store.listArchived().includes('old'));
  assert.ok(store.listProjects().includes('empty'), 'a project with no dated records is left alone');
  assert.ok(store.listProjects().includes('busy'));
});

test('retention settings are validated', () => {
  const { store } = clockStore('2026-01-10T12:00:00Z');
  assert.throws(() => store.setConfig('retention.archiveAfterDays', -1), /retention\.archiveAfterDays must be a whole number from 0 to 3650/);
  store.setConfig('retention.expireAfterDays', '0');
  assert.equal(store.config().retention.expireAfterDays, 0);
});
