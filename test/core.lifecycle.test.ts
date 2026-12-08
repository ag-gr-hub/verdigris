import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, VerdigrisError } from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function tempStore(now: () => Date = () => new Date('2026-06-01T12:00:00')) {
  const root = mkdtempSync(join(tmpdir(), 'vg-life-'));
  const store = openStore(root, { now });
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, root };
}

const code = (c: string) => (e: unknown) => e instanceof VerdigrisError && e.code === c;

test('summary edit, rename, archive and unarchive keep files and sessions in step', () => {
  const { store, root } = tempStore();
  store.addProject('app');
  store.addFinding('app', 'Cache keys include the tenant');
  store.addTask('app', 'Ship it');
  store.setSummary('app', 'A billing service.\n\n');
  assert.equal(store.getSummary('app'), 'A billing service.\n');
  assert.throws(() => store.setSummary('nope', 'x'), code('NOT_FOUND'));
  const { session } = store.startSession('app');
  store.endSession(session.id, 'Looked at caching');

  store.addProject('taken');
  assert.throws(() => store.renameProject('app', 'taken'), code('CONFLICT'));
  assert.throws(() => store.renameProject('app', '../x'), code('INVALID'));
  store.renameProject('app', 'billing');
  assert.deepEqual(store.listProjects(), ['billing', 'taken']);
  assert.match(readFileSync(join(root, 'billing', 'FINDINGS.md'), 'utf8'), /^# billing findings/);
  assert.equal(store.getFindings('billing')[0]!.project, 'billing');
  assert.equal(store.lastSession('billing')?.summary, 'Looked at caching');
  assert.equal(store.search('tenant')[0]?.project, 'billing');

  store.archiveProject('billing');
  assert.deepEqual(store.listProjects(), ['taken']);
  assert.deepEqual(store.listArchived(), ['billing']);
  assert.deepEqual(store.search('tenant'), []);
  store.addProject('billing');
  assert.throws(() => store.unarchiveProject('billing'), code('CONFLICT'));
  store.deleteProject('billing');
  store.unarchiveProject('billing');
  assert.equal(store.getFindings('billing').length, 1);
  assert.throws(() => store.unarchiveProject('billing'), code('NOT_FOUND'));
});

test('deleting a project moves it to the trash and restore brings it back', () => {
  const { store, root } = tempStore();
  store.addProject('gone');
  store.addFinding('gone', 'Remember this');
  const entry = store.deleteProject('gone');
  assert.equal(entry.kind, 'project');
  assert.deepEqual(store.listProjects(), []);
  assert.equal(store.listTrash().length, 1);
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^\.trash\/$/m);
  store.restoreTrash(entry.id);
  assert.equal(store.getFindings('gone')[0]!.text, 'Remember this');
  assert.deepEqual(store.listTrash(), []);
  assert.throws(() => store.restoreTrash(entry.id), code('NOT_FOUND'));
  assert.throws(() => store.restoreTrash('../../etc'), code('INVALID'));
});

test('findings: remove and restore keep id, date and metadata', () => {
  const { store, root } = tempStore();
  const a = store.addFinding('app', 'First', { type: 'bug' });
  const b = store.addFinding('app', 'Second');
  store.setPinned('app', a.id, true);
  const before = readFileSync(join(root, 'app', 'FINDINGS.md'), 'utf8');
  const entry = store.removeFinding('app', a.id);
  assert.deepEqual(store.getFindings('app').map((f) => f.id), [b.id]);
  assert.throws(() => store.removeFinding('app', a.id), code('NOT_FOUND'));
  store.restoreTrash(entry.id);
  const back = store.getFinding('app', a.id)!;
  assert.equal(back.type, 'bug');
  assert.equal(back.pinned, true);
  assert.equal(back.created, a.created);
  assert.equal(readFileSync(join(root, 'app', 'FINDINGS.md'), 'utf8').split('\n').sort().join('\n'), before.split('\n').sort().join('\n'));
});

test('pinned findings never decay in search', () => {
  let now = new Date('2026-01-01T12:00:00');
  const { store } = tempStore(() => now);
  const a = store.addFinding('app', 'Websocket heartbeat interval', { type: 'bug' });
  now = new Date('2026-12-01T12:00:00');
  const decayed = store.search('heartbeat')[0]!.score;
  assert.ok(decayed < 0.1);
  store.setPinned('app', a.id, true);
  const hit = store.search('heartbeat')[0]!;
  assert.equal(hit.score, 1);
  assert.equal(hit.pinned, true);
  store.setPinned('app', a.id, false);
  assert.equal(store.getFinding('app', a.id)!.pinned, undefined);
});

test('review queue: low confidence and contradictions, approve and reject', () => {
  const { store } = tempStore();
  const low = store.addFinding('app', 'Maybe the pool leaks', { confidence: 0.3 });
  const sure = store.addFinding('app', 'Pool size is 20', { confidence: 0.9 });
  assert.equal(low.review, true);
  assert.equal(sure.review, undefined);
  assert.throws(() => store.addFinding('app', 'x', { confidence: 2 }), code('INVALID'));
  const x = store.addFinding('app', 'Retries are safe');
  const y = store.addFinding('app', 'Retries double charge');
  store.contradict('app', x.id, y.id, 'Seen in staging');
  const queue = store.reviewQueue();
  assert.deepEqual(queue.map((i) => i.finding.id).sort(), [low.id, x.id, y.id].sort());
  assert.deepEqual(queue.find((i) => i.finding.id === low.id)!.reasons, ['low-confidence']);
  assert.equal(queue.find((i) => i.finding.id === x.id)!.conflicts[0]!.id, y.id);

  store.resolveReview('app', low.id, 'approve');
  assert.equal(store.getFinding('app', low.id)!.review, undefined);
  const won = store.resolveReview('app', y.id, 'approve');
  assert.equal(won.status, 'active');
  assert.equal(won.contradicts, undefined);
  const lost = store.getFinding('app', x.id)!;
  assert.equal(lost.status, 'superseded');
  assert.equal(lost.supersededBy, y.id);
  assert.deepEqual(store.reviewQueue(), []);

  const p = store.addFinding('app', 'Queue is FIFO');
  const q = store.addFinding('app', 'Queue is LIFO');
  store.contradict('app', p.id, q.id, 'Docs disagree');
  const rejected = store.resolveReview('app', q.id, 'reject', 'Docs were wrong');
  assert.equal(rejected.status, 'retracted');
  assert.equal(rejected.reason, 'Docs were wrong');
  assert.equal(store.getFinding('app', p.id)!.status, 'active', 'the partner is released');
  assert.throws(() => store.resolveReview('app', p.id, 'maybe' as 'approve'), code('INVALID'));
  assert.throws(() => store.reviewQueue('missing'), code('NOT_FOUND'));
});

test('reinstate undoes retract and supersede; history follows the chain', () => {
  const { store } = tempStore();
  const v1 = store.addFinding('app', 'Timeout 5s');
  const v2 = store.addFinding('app', 'Timeout 10s');
  const v3 = store.addFinding('app', 'Timeout 30s');
  store.supersede('app', v1.id, v2.id);
  store.supersede('app', v2.id, v3.id);
  const h = store.findingHistory('app', v2.id);
  assert.deepEqual(h.history.map((f) => f.id), [v1.id, v2.id, v3.id]);
  assert.deepEqual(store.findingHistory('app', v1.id).history.length, 3);
  store.retract('app', v3.id, 'Wrong');
  const back = store.reinstate('app', v3.id);
  assert.equal(back.status, 'active');
  assert.equal(back.reason, undefined);
  assert.equal(store.reinstate('app', v1.id).supersededBy, undefined);
  assert.throws(() => store.findingHistory('app', 'f00000000'), code('NOT_FOUND'));
});

test('tasks: edit, reopen, reorder, remove and restore in place', () => {
  const { store } = tempStore();
  const a = store.addTask('app', 'One');
  const b = store.addTask('app', 'Two');
  const c = store.addTask('app', 'Three');
  assert.equal(store.updateTask('app', a.id, { text: 'One, renamed' }).text, 'One, renamed');
  store.completeTask('app', b.id);
  assert.equal(store.reopenTask('app', b.id).done, false);
  assert.deepEqual(store.moveTask('app', c.id, 0).map((t) => t.id), [c.id, a.id, b.id]);
  assert.deepEqual(store.moveTask('app', c.id, 99).map((t) => t.id), [a.id, b.id, c.id]);
  assert.deepEqual(store.moveTask('app', a.id, 1).map((t) => t.id), [b.id, a.id, c.id]);
  assert.throws(() => store.moveTask('app', a.id, -1), code('INVALID'));
  const entry = store.removeTask('app', a.id);
  assert.deepEqual(store.getTasks('app').map((t) => t.id), [b.id, c.id]);
  store.restoreTrash(entry.id);
  assert.deepEqual(store.getTasks('app').map((t) => t.id), [b.id, a.id, c.id]);
  assert.throws(() => store.updateTask('app', 't00000000', { done: true }), code('NOT_FOUND'));
});

test('export and import round-trip a project, merge skips known ids', () => {
  const { store } = tempStore();
  store.addProject('src', 'Source summary');
  const a = store.addFinding('src', 'Use ULIDs', { type: 'decision' });
  const b = store.addFinding('src', 'UUIDv4 sorts badly');
  store.contradict('src', a.id, b.id, 'Ordering');
  store.setPinned('src', a.id, true);
  store.addTask('src', 'Migrate ids');
  const data = JSON.parse(JSON.stringify(store.exportProject('src')));
  assert.equal(data.format, 'verdigris-project');

  assert.throws(() => store.importProject(data), code('CONFLICT'));
  const r = store.importProject(data, { as: 'copy' });
  assert.deepEqual(r, { project: 'copy', findings: 2, tasks: 1, skipped: 0, duplicates: [], similar: [] });
  const copied = store.getFinding('copy', a.id)!;
  assert.equal(copied.pinned, true);
  assert.equal(copied.status, 'contradicted');
  assert.deepEqual(copied.contradicts, [b.id]);
  assert.equal(store.getSummary('copy'), 'Source summary\n');
  assert.equal(store.importProject(data, { as: 'copy', merge: true }).skipped, 3);

  assert.throws(() => store.importProject({ format: 'other' }), code('INVALID'));
  assert.throws(() => store.importProject({ ...data, findings: [{ id: 'nope' }] }, { as: 'bad' }), /finding 1: id must be f followed by 8 hex digits/);
  assert.throws(() => store.importProject({ ...data }, { as: '../x' }), code('INVALID'));
  assert.equal(existsSync(join(store.root, 'bad')), false, 'validation happens before writing');
});

test('config: defaults, set, unset, validation and a broken file', () => {
  const { store, root } = tempStore();
  assert.equal(store.config().hook.scoreFloor, 0.05);
  assert.equal(store.setConfig('hook.scoreFloor', '0.2').hook.scoreFloor, 0.2);
  assert.deepEqual(store.setConfig('keywords.stop', 'Deploy, release').keywords.stop, ['deploy', 'release']);
  assert.equal(store.setConfig('retentionDays', 7).retentionDays, 7);
  assert.throws(() => store.setConfig('retentionDays', '1.5'), /whole number from 1 to 3650/);
  assert.throws(() => store.setConfig('nope', 1), /unknown config key: nope/);
  assert.equal(store.setConfig('hook.scoreFloor', undefined).hook.scoreFloor, 0.05);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'config.json'), 'utf8')), { hook: {}, keywords: { stop: ['deploy', 'release'] }, retentionDays: 7 });
  writeFileSync(join(root, 'config.json'), '{ nope');
  assert.throws(() => store.config(), /not valid JSON/);
  writeFileSync(join(root, 'config.json'), '{"reviewBelow": 4}');
  assert.throws(() => store.config(), /reviewBelow must be a number from 0 to 1/);
  assert.equal(store.addFinding('app', 'Still works', { confidence: 0.4 }).review, true, 'a broken config falls back to defaults when recording');
});

test('prune drops old trash and ended sessions; stats count everything', () => {
  let now = new Date('2026-01-01T12:00:00');
  const { store } = tempStore(() => now);
  const f = store.addFinding('app', 'Old', { type: 'bug' });
  store.addFinding('app', 'Pinned', { type: 'decision' });
  store.setPinned('app', store.getFindings('app')[1]!.id, true);
  store.addTask('app', 'Open');
  store.removeFinding('app', f.id);
  const { session } = store.startSession('app');
  store.endSession(session.id, 'Done');
  now = new Date('2026-03-01T12:00:00');
  store.addFinding('app', 'New', { confidence: 0.1 });
  const s = store.stats();
  assert.equal(s.projects, 1);
  assert.equal(s.findings.total, 2);
  assert.equal(s.findings.pinned, 1);
  assert.equal(s.findings.review, 1);
  assert.equal(s.findings.byType.decision, 1);
  assert.equal(s.findings.byType.untyped, 1);
  assert.equal(s.findings.byAge.fresh, 1);
  assert.equal(s.tasks.open, 1);
  assert.equal(s.trash, 1);
  assert.deepEqual(store.prune(), { trash: 1, sessions: 1 });
  assert.equal(store.stats().trash, 0);
  assert.equal(store.emptyTrash(), 0);
});

test('import rejects invalid field types before creating a project', () => {
  const { store } = tempStore();
  const f = { id: 'f12345678', text: 'note', status: 'active', created: '2026-10-01' };
  for (const patch of [{ created: [f.created] }, { id: [f.id] }, { review: 'true' }, { contradicts: [42] }]) {
    assert.throws(() => store.importProject({ format: 'verdigris-project', version: 1, project: 'demo',
      tasks: [], findings: [f, { ...f, id: 'f87654321', ...patch }] }), code('INVALID'));
    assert.deepEqual(store.listProjects(), []);
  }
});

test('a failed import merge leaves existing findings intact', () => {
  const { store, root } = tempStore();
  store.addFinding('demo', 'existing');
  const file = join(root, 'demo', 'FINDINGS.md');
  const before = readFileSync(file, 'utf8');
  const data = store.exportProject('demo');
  data.findings[0]!.id = 'f12345678';
  const tasks = join(root, 'demo', 'tasks.md');
  rmSync(tasks, { force: true });
  mkdirSync(tasks);
  assert.throws(() => store.importProject(data, { merge: true }));
  assert.equal(readFileSync(file, 'utf8'), before);
});
