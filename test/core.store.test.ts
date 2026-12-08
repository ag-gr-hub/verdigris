import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, validProjectName, parseFindings, parseTasks, sanitizeQuery, decayFactor, VerdigrisError,
} from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function tempStore(now?: () => Date) {
  const root = mkdtempSync(join(tmpdir(), 'vg-core-'));
  const store = openStore(root, now ? { now } : {});
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, root };
}

const fixed = (iso: string) => () => new Date(`${iso}T12:00:00`);

test('openStore honours VERDIGRIS_HOME', () => {
  const prev = process.env.VERDIGRIS_HOME;
  process.env.VERDIGRIS_HOME = join(tmpdir(), 'vg-env-check');
  try {
    assert.equal(openStore().root, join(tmpdir(), 'vg-env-check'));
  } finally {
    if (prev === undefined) delete process.env.VERDIGRIS_HOME; else process.env.VERDIGRIS_HOME = prev;
  }
});

test('projects: create, list, reject bad names', () => {
  const t = tempStore();
  t.store.addProject('alpha', '# Alpha\n\nA web app.');
  t.store.addProject('beta');
  assert.throws(() => t.store.addProject('ALPHA'), /capitalization/);
  assert.deepEqual(t.store.listProjects(), ['alpha', 'beta']);
  assert.match(readFileSync(join(t.root, 'alpha', 'summary.md'), 'utf8'), /A web app/);
  assert.ok(existsSync(join(t.root, 'alpha', 'FINDINGS.md')));
  assert.match(readFileSync(join(t.root, '.gitignore'), 'utf8'), /\.index\.db/);
  for (const bad of ['../x', '.hidden', 'a/b', '']) {
    assert.throws(() => t.store.addProject(bad), VerdigrisError);
  }
});

test('addFinding writes the documented line format under a date heading', () => {
  const t = tempStore(fixed('2026-12-05'));
  const f = t.store.addFinding('app', 'Use WAL mode', { type: 'decision', source: 'tool' });
  assert.match(f.id, /^f[0-9a-f]{8}$/);
  const md = readFileSync(join(t.root, 'app', 'FINDINGS.md'), 'utf8');
  assert.ok(md.includes('## 2026-12-05\n\n'));
  assert.ok(md.includes(`- [decision] Use WAL mode <!-- id:${f.id} source:tool status:active -->`));
  t.store.addFinding('app', 'second one');
  const again = t.store.getFindings('app');
  assert.equal(again.length, 2);
  assert.equal(again[1]!.type, undefined);
  assert.equal(again[0]!.created, '2026-12-05');
  // still one heading for the day
  assert.equal(readFileSync(join(t.root, 'app', 'FINDINGS.md'), 'utf8').match(/## 2026-12-05/g)!.length, 1);
});

test('new day gets a new heading', () => {
  let day = '2026-12-04';
  const t = tempStore(() => new Date(`${day}T12:00:00`));
  t.store.addFinding('app', 'one');
  day = '2026-12-05';
  t.store.addFinding('app', 'two');
  const fs = t.store.getFindings('app');
  assert.deepEqual(fs.map((f) => f.created), ['2026-12-04', '2026-12-05']);
});

test('round trip keeps hand-written and unknown lines intact', () => {
  const t = tempStore(fixed('2026-12-05'));
  t.store.addProject('app');
  const original = [
    '# app findings',
    '',
    'Some free text the user wrote.',
    '',
    '## Notes',
    '- not a finding, no date heading',
    '',
    '## 2026-11-01',
    '',
    '- [pitfall] hand written, no id',
    '- [weird] tag that is not a type',
    '- [bug] tracked <!-- id:fdeadbeef status:active custom:keep%20me -->',
    '  - nested detail line',
    '',
  ].join('\n');
  writeFileSync(join(t.root, 'app', 'FINDINGS.md'), original);

  const fs = t.store.getFindings('app');
  assert.deepEqual(fs.map((f) => f.text), ['hand written, no id', '[weird] tag that is not a type', 'tracked']);
  assert.equal(fs[0]!.type, 'pitfall');
  assert.equal(fs[1]!.type, undefined);
  assert.equal(fs[0]!.created, '2026-11-01');
  // ids of hand-written lines are stable across reads
  assert.equal(t.store.getFindings('app')[0]!.id, fs[0]!.id);

  t.store.addFinding('app', 'fresh');
  t.store.retract('app', 'fdeadbeef', 'wrong after all');
  const after = readFileSync(join(t.root, 'app', 'FINDINGS.md'), 'utf8');
  const lines = after.split('\n');
  for (const keep of ['Some free text the user wrote.', '- not a finding, no date heading',
    '- [pitfall] hand written, no id', '- [weird] tag that is not a type', '  - nested detail line']) {
    assert.ok(lines.includes(keep), `lost line: ${keep}`);
  }
  assert.ok(after.includes('- [bug] tracked <!-- id:fdeadbeef status:retracted reason:wrong%20after%20all changed:2026-12-05 custom:keep%20me -->'));
  const r = t.store.getFindings('app').find((f) => f.id === 'fdeadbeef')!;
  assert.equal(r.reason, 'wrong after all');

  // mutating a hand-written line pins its id into the file
  t.store.supersede('app', fs[0]!.id, 'fdeadbeef');
  assert.ok(readFileSync(join(t.root, 'app', 'FINDINGS.md'), 'utf8').includes(`id:${fs[0]!.id}`));
  assert.equal(t.store.getFindings('app').find((f) => f.id === fs[0]!.id)!.supersededBy, 'fdeadbeef');
});

test('text is flattened and cannot break the metadata comment', () => {
  const t = tempStore();
  const f = t.store.addFinding('app', 'line one\nline two --> <!-- x');
  const back = t.store.getFindings('app');
  assert.equal(back.length, 1);
  assert.equal(back[0]!.id, f.id);
  assert.ok(!back[0]!.text.includes('\n'));
  assert.throws(() => t.store.addFinding('app', '   '), VerdigrisError);
  assert.throws(() => t.store.addFinding('app', 'x', { type: 'nope' as never }), VerdigrisError);
});

test('lifecycle: supersede, retract, contradict, filters', () => {
  const t = tempStore();
  const a = t.store.addFinding('app', 'old approach', { type: 'pattern' });
  const b = t.store.addFinding('app', 'new approach', { type: 'pattern' });
  const c = t.store.addFinding('app', 'claim one');
  const d = t.store.addFinding('app', 'claim two');
  const e = t.store.addFinding('app', 'mistake');
  t.store.supersede('app', a.id, b.id);
  t.store.retract('app', e.id, 'never true');
  t.store.contradict('app', c.id, d.id, 'they disagree');

  const by = new Map(t.store.getFindings('app').map((f) => [f.id, f]));
  assert.equal(by.get(a.id)!.status, 'superseded');
  assert.equal(by.get(a.id)!.supersededBy, b.id);
  assert.equal(by.get(e.id)!.status, 'retracted');
  assert.equal(by.get(c.id)!.status, 'contradicted');
  assert.equal(by.get(d.id)!.status, 'contradicted');
  assert.equal(by.get(d.id)!.reason, 'they disagree');
  assert.deepEqual(t.store.getFindings('app', { status: 'active' }).map((f) => f.id), [b.id]);

  assert.throws(() => t.store.supersede('app', 'f00000000', b.id), /not found/);
  assert.throws(() => t.store.supersede('app', a.id, 'f00000000'), /not found/);
  assert.throws(() => t.store.supersede('app', a.id, a.id), VerdigrisError);
  assert.throws(() => t.store.retract('missing', a.id, 'x'), /not found/);
});

test('tasks: add, complete, preserve other lines', () => {
  const t = tempStore(fixed('2026-12-05'));
  t.store.addProject('app');
  writeFileSync(join(t.root, 'app', 'tasks.md'), '# app tasks\n\nIntro text.\n\n- [ ] hand task\n\n## Later\nnotes\n');
  const task = t.store.addTask('app', 'write docs');
  assert.match(task.id, /^t[0-9a-f]{8}$/);
  const md = readFileSync(join(t.root, 'app', 'tasks.md'), 'utf8');
  assert.ok(md.includes(`- [ ] write docs <!-- id:${task.id} date:2026-12-05 -->`));
  assert.ok(md.includes('Intro text.') && md.includes('## Later\nnotes'));
  assert.ok(md.indexOf('write docs') > md.indexOf('hand task') && md.indexOf('write docs') < md.indexOf('## Later'));

  t.store.completeTask('app', task.id);
  t.store.completeTask('app', task.id); // idempotent
  const tasks = t.store.getTasks('app');
  assert.deepEqual(tasks.map((x) => [x.text, x.done]), [['hand task', false], ['write docs', true]]);
  assert.ok(readFileSync(join(t.root, 'app', 'tasks.md'), 'utf8').includes('done:2026-12-05'));
  assert.throws(() => t.store.completeTask('app', 't00000000'), /not found/);
  assert.deepEqual(parseTasks('x', '- [X] Upper <!-- id:tabc12345 -->')[0]!.task.done, true);
});

test('sessions: prior summary is returned per project', () => {
  const t = tempStore();
  const first = t.store.startSession('app');
  assert.equal(first.prior, undefined);
  t.store.endSession(first.session.id, 'did the parser');
  const other = t.store.startSession('other');
  assert.equal(other.prior, undefined);
  const second = t.store.startSession('app');
  assert.equal(second.prior?.id, first.session.id);
  assert.equal(second.prior?.summary, 'did the parser');
  assert.equal(t.store.startSession().prior?.summary, 'did the parser');
  assert.equal(readdirSync(join(t.root, '.sessions')).length, 4);
  assert.throws(() => t.store.endSession('s00000000', 'x'), /not found/);
  assert.throws(() => t.store.endSession('../etc', 'x'), VerdigrisError);
});

test('no stray temp or lock files after writes', () => {
  const t = tempStore();
  for (let i = 0; i < 5; i++) t.store.addFinding('app', `finding ${i}`);
  t.store.addTask('app', 'task');
  const left = readdirSync(join(t.root, 'app')).filter((n) => n.endsWith('.tmp') || n.endsWith('.lock'));
  assert.deepEqual(left, []);
});

test('parseFindings ignores bullets outside date sections unless they carry an id', () => {
  const md = '# x\n- loose\n- kept <!-- id:f12345678 date:2026-01-02 -->\n';
  const p = parseFindings('x', md);
  assert.equal(p.length, 1);
  assert.equal(p[0]!.finding.created, '2026-01-02');
});

test('helpers: sanitizeQuery and decayFactor', () => {
  assert.equal(sanitizeQuery('  '), '');
  assert.equal(sanitizeQuery('a'), '');
  assert.equal(sanitizeQuery('NEAR(foo AND "bar") OR x*'), '"near"* OR "foo"* OR "and"* OR "bar"* OR "or"');
  const now = new Date('2026-12-05T00:00:00');
  assert.equal(decayFactor('decision', '2000-01-01', now), 1);
  assert.ok(Math.abs(decayFactor('bug', '2026-11-05', now) - 0.5) < 0.02);
  assert.ok(Math.abs(decayFactor('workaround', '2026-10-06', now) - 0.5) < 0.02);
  assert.ok(Math.abs(decayFactor(undefined, '2026-08-07', now) - 0.5) < 0.02);
  assert.ok(Math.abs(decayFactor('pattern', '2025-12-05', now) - 0.5) < 0.02);
  assert.equal(decayFactor('context', '1990-01-01', now), 0.05);
});

test('contradict is safe to call twice and accumulates partners', () => {
  const t = tempStore();
  const a = t.store.addFinding('app', 'alpha');
  const b = t.store.addFinding('app', 'beta');
  const c = t.store.addFinding('app', 'gamma');
  t.store.contradict('app', a.id, b.id, 'conflict');
  const path = join(t.root, 'app', 'FINDINGS.md');
  const once = readFileSync(path, 'utf8');
  t.store.contradict('app', a.id, b.id, 'conflict');
  t.store.contradict('app', b.id, a.id, 'conflict');
  assert.equal(readFileSync(path, 'utf8'), once);
  t.store.contradict('app', a.id, c.id, 'conflict');
  const line = readFileSync(path, 'utf8').split('\n').find((l) => l.includes(`id:${a.id}`))!;
  assert.ok(line.includes(`contradicts:${encodeURIComponent([b.id, c.id].sort().join(','))}`));
});

test('lastSession is read-only and ignores open sessions', () => {
  let clock = Date.parse('2026-12-05T10:00:00Z');
  const t = tempStore(() => new Date(clock++));
  assert.equal(t.store.lastSession(), undefined);
  assert.ok(!existsSync(join(t.root, '.sessions')));
  const s1 = t.store.startSession('app');
  t.store.endSession(s1.session.id, 'one');
  const s2 = t.store.startSession('app'); // left open
  void s2;
  const before = readdirSync(join(t.root, '.sessions')).sort();
  assert.equal(t.store.lastSession('app')?.id, s1.session.id);
  assert.equal(t.store.lastSession()?.id, s1.session.id);
  assert.equal(t.store.lastSession('other'), undefined);
  assert.deepEqual(readdirSync(join(t.root, '.sessions')).sort(), before);
  const s3 = t.store.startSession('app');
  t.store.endSession(s3.session.id, 'three');
  assert.equal(t.store.lastSession('app')?.summary, 'three');
});

test('store .gitignore is completed, not replaced', () => {
  const t = tempStore();
  mkdirSync(t.root, { recursive: true });
  writeFileSync(join(t.root, '.gitignore'), 'personal-notes/\n.index.db');
  t.store.addProject('app');
  const gi = readFileSync(join(t.root, '.gitignore'), 'utf8').split('\n');
  assert.equal(gi[0], 'personal-notes/');
  for (const l of ['.index.db', '.index.db-*', '*.lock', '.sessions/*.lock', '*.tmp']) assert.ok(gi.includes(l), l);
  assert.equal(gi.filter((l) => l === '.index.db').length, 1);
});

test('Windows project names cannot alias devices or a directory without its trailing dot', () => {
  for (const name of ['NUL', 'CoM1.txt', 'demo.']) assert.equal(validProjectName(name, 'win32'), false);
  assert.equal(validProjectName('console', 'win32'), true);
});
