import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync,
  symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_TEXT, openStore, VerdigrisError, withLock } from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function tempDir(prefix = 'vg-hard-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => {
    try { chmodSync(dir, 0o755); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function tempStore(now?: () => Date) {
  const root = join(tempDir(), 'store');
  const store = openStore(root, now ? { now } : {});
  cleanups.unshift(() => store.close());
  return { store, root };
}

const invalid = (code: string) => (e: unknown) => e instanceof VerdigrisError && e.code === code;

// (1)
test('a project that is a symlink out of the store is refused for reads and writes', () => {
  const { store, root } = tempStore();
  store.addProject('inside');
  const outside = tempDir('vg-outside-');
  writeFileSync(join(outside, 'FINDINGS.md'), '# x\n\n## 2026-01-01\n\n- secret outside the store\n');
  symlinkSync(outside, join(root, 'evil'), 'junction');

  assert.throws(() => store.getFindings('evil'), invalid('INVALID'));
  assert.throws(() => store.addFinding('evil', 'write through link'), invalid('INVALID'));
  assert.throws(() => store.addTask('evil', 'x'), invalid('INVALID'));
  assert.throws(() => store.getSummary('evil'), invalid('INVALID'));
  assert.deepEqual(store.search('secret', { project: 'evil' }), []);
  assert.equal(readFileSync(join(outside, 'FINDINGS.md'), 'utf8').includes('write through link'), false);

  // A file inside a real project dir that links outside is refused too.
  const file = join(tempDir('vg-outside-'), 'tasks.md');
  writeFileSync(file, '- [ ] outside task\n');
  rmSync(join(root, 'inside', 'tasks.md'));
  symlinkSync(file, join(root, 'inside', 'tasks.md'));
  assert.throws(() => store.getTasks('inside'), invalid('INVALID'));
  assert.throws(() => store.addTask('inside', 'x'), invalid('INVALID'));

  // Search skips the escaping content instead of failing.
  assert.deepEqual(store.search('secret outside').map((h) => h.project), []);
  assert.ok(!store.listProjects().includes('evil'));
});

test('a store root reached through a symlink still works', () => {
  const real = tempDir();
  const link = join(tempDir(), 'link');
  symlinkSync(real, link, 'junction');
  const store = openStore(link);
  cleanups.unshift(() => store.close());
  store.addFinding('app', 'through the root link');
  assert.equal(store.search('root link').length, 1);
});

// (2)
test('atomic writes keep the existing file mode', { skip: process.platform === 'win32' && 'requires POSIX mode bits' }, () => {
  const { store, root } = tempStore();
  store.addFinding('app', 'first');
  const path = join(root, 'app', 'FINDINGS.md');
  chmodSync(path, 0o640);
  store.addFinding('app', 'second');
  assert.equal(statSync(path).mode & 0o777, 0o640);
  chmodSync(path, 0o600);
  store.retract('app', store.getFindings('app')[0]!.id, 'nope');
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

// (3)
test('duplicate hand-written tasks get distinct stable ids and complete independently', () => {
  const { store, root } = tempStore();
  store.addProject('app');
  const path = join(root, 'app', 'tasks.md');
  writeFileSync(path, '# tasks\n\n- [ ] same text\n- [ ] same text\n- [ ] same text\n');
  const before = store.getTasks('app');
  assert.equal(new Set(before.map((t) => t.id)).size, 3);
  assert.deepEqual(store.getTasks('app').map((t) => t.id), before.map((t) => t.id));

  store.completeTask('app', before[1]!.id);
  const after = store.getTasks('app');
  assert.deepEqual(after.map((t) => t.id), before.map((t) => t.id), 'ids unchanged after pinning one');
  assert.deepEqual(after.map((t) => t.done), [false, true, false]);
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.startsWith('- ['));
  assert.ok(lines[1]!.includes(`id:${before[1]!.id}`));
  assert.ok(!lines[0]!.includes('<!--') && !lines[2]!.includes('<!--'), 'untouched lines stay as written');

  store.completeTask('app', before[2]!.id);
  assert.deepEqual(store.getTasks('app').map((t) => t.done), [false, true, true]);
});

test('duplicate hand-written findings get distinct stable ids', () => {
  const { store, root } = tempStore();
  store.addProject('app');
  const path = join(root, 'app', 'FINDINGS.md');
  writeFileSync(path, '# f\n\n## 2026-11-01\n\n- [bug] twin\n- [bug] twin\n');
  const [a, b] = store.getFindings('app');
  assert.notEqual(a!.id, b!.id);
  store.retract('app', a!.id, 'first only');
  const after = store.getFindings('app');
  assert.deepEqual(after.map((f) => f.id), [a!.id, b!.id]);
  assert.deepEqual(after.map((f) => f.status), ['retracted', 'active']);
});

// (4)
test('a lock held by a live owner is never taken over, even when old', () => {
  const dir = tempDir();
  const path = join(dir, 'file.md');
  const lock = `${path}.lock`;
  const other = `${hostname()}:${process.pid}:abcdef`;
  writeFileSync(lock, other);
  const old = new Date(Date.now() - 3_600_000);
  utimesSync(lock, old, old);
  assert.throws(() => withLock(path, () => 1, { timeoutMs: 80 }), invalid('LOCKED'));
  assert.equal(readFileSync(lock, 'utf8'), other);
});

test('a lock left by a dead process is taken over and cleaned up', () => {
  const dir = tempDir();
  const path = join(dir, 'file.md');
  writeFileSync(`${path}.lock`, `${hostname()}:2147483646:abcdef`);
  assert.equal(withLock(path, () => 42, { timeoutMs: 500 }), 42);
  assert.ok(!existsSync(`${path}.lock`));
});

test('only the owner removes its lock', () => {
  const dir = tempDir();
  const path = join(dir, 'file.md');
  withLock(path, () => {
    const mine = readFileSync(`${path}.lock`, 'utf8');
    assert.match(mine, new RegExp(`^${hostname()}:${process.pid}:[0-9a-f]+$`));
    writeFileSync(`${path}.lock`, `${hostname()}:${process.pid}:0000`); // someone else's now
  });
  assert.ok(existsSync(`${path}.lock`));
});

test('first-use file creation happens under the writer lock', () => {
  const { store, root } = tempStore();
  mkdirSync(join(root, 'app'), { recursive: true });
  const path = join(root, 'app', 'FINDINGS.md');
  writeFileSync(`${path}.lock`, `${hostname()}:${process.pid}:feed`);
  assert.throws(() => store.addFinding('app', 'blocked'), invalid('LOCKED'));
  assert.ok(!existsSync(path), 'no file created while another writer holds the lock');
  rmSync(`${path}.lock`);
  store.addFinding('app', 'now fine');
  assert.match(readFileSync(path, 'utf8'), /^# app findings\n/);
});

// (5)
test('text that starts with a type tag or backslash round-trips unchanged', () => {
  const { store } = tempStore();
  const texts = ['[decision] this is literal', '[pitfall]no space', '\\[escaped already', '\\plain backslash', '[x] odd'];
  const ids = texts.map((t) => store.addFinding('app', t).id);
  const tagged = store.addFinding('app', '[bug] literal after a real tag', { type: 'pattern' });
  const got = new Map(store.getFindings('app').map((f) => [f.id, f]));
  texts.forEach((t, i) => {
    assert.equal(got.get(ids[i]!)!.text, t);
    assert.equal(got.get(ids[i]!)!.type, undefined);
  });
  assert.equal(got.get(tagged.id)!.text, '[bug] literal after a real tag');
  assert.equal(got.get(tagged.id)!.type, 'pattern');
  // and still unchanged after the line is rewritten
  store.retract('app', ids[0]!, 'check rewrite');
  assert.equal(store.getFinding('app', ids[0]!)!.text, texts[0]);
});

// (6)
test('finding, task and summary text is capped', () => {
  const { store } = tempStore();
  const ok = 'a'.repeat(MAX_TEXT);
  const tooLong = 'a'.repeat(MAX_TEXT + 1);
  assert.equal(MAX_TEXT, 8000);
  assert.equal(store.addFinding('app', ok).text.length, MAX_TEXT);
  assert.throws(() => store.addFinding('app', tooLong), invalid('INVALID'));
  assert.throws(() => store.addTask('app', tooLong), invalid('INVALID'));
  assert.throws(() => store.addProject('app', tooLong), invalid('INVALID'));
  const f = store.getFindings('app')[0]!;
  assert.throws(() => store.retract('app', f.id, tooLong), invalid('INVALID'));
  assert.throws(() => store.addFinding('app', tooLong), /8000/);
});

// (7)
test('search works on a read-only store without writing anything', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const { store, root } = tempStore();
  store.addFinding('app', 'readonly search target');
  store.close();
  rmSync(join(root, '.gitignore'), { force: true });
  for (const f of readdirSync(root)) if (f.startsWith('.index.db')) rmSync(join(root, f));
  const listing = () => readdirSync(root).sort();
  const before = listing();
  chmodSync(join(root, 'app'), 0o555);
  chmodSync(root, 0o555);
  cleanups.unshift(() => { chmodSync(root, 0o755); chmodSync(join(root, 'app'), 0o755); });

  const ro = openStore(root);
  cleanups.unshift(() => ro.close());
  assert.equal(ro.search('readonly target').length, 1);
  assert.equal(ro.indexInMemory, true);
  assert.deepEqual(ro.listProjects(), ['app']);
  ro.reindex();
  assert.equal(ro.search('target').length, 1);
  assert.deepEqual(listing(), before);
});

test('a read-only index file falls back to memory', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const { store, root } = tempStore();
  store.addFinding('app', 'stale index fallback');
  store.search('fallback');
  store.close();
  for (const f of readdirSync(root)) if (f.startsWith('.index.db')) chmodSync(join(root, f), 0o444);
  store.addFinding('app', 'added after the index went read-only');
  const s2 = openStore(root);
  cleanups.unshift(() => s2.close());
  assert.equal(s2.search('read only').length, 1);
});

// (8)
test('project name is validated before the store is checked', () => {
  const missing = openStore(join(tempDir(), 'does-not-exist'));
  assert.throws(() => missing.search('anything', { project: '../x' }), invalid('INVALID'));
  assert.throws(() => missing.search('', { project: '../x' }), invalid('INVALID'));
  assert.deepEqual(missing.search('anything', { project: 'fine' }), []);
});

// (9)
test('scores are normalised to the best hit and land in (0, 1]', () => {
  const now = () => new Date('2026-12-05T12:00:00');
  const { store, root } = tempStore(now);
  store.addProject('api');
  // Every finding contains the term: raw bm25 is near zero here.
  writeFileSync(join(root, 'api', 'FINDINGS.md'), [
    '# api findings', '',
    '## 2026-12-05', '',
    '- [decision] redis keys are namespaced per tenant',
    '- [pattern] redis pool size follows worker count',
    '',
    '## 2026-11-05', '',
    '- [bug] redis connection pool exhausted under load',
    '',
  ].join('\n'));
  const hits = store.search('redis');
  assert.equal(hits.length, 3);
  for (const h of hits) assert.ok(h.score > 0 && h.score <= 1, String(h.score));
  assert.ok(hits[0]!.score > 0.5, `best hit should be near 1, got ${hits[0]!.score}`);
  const bug = hits.find((h) => h.type === 'bug')!;
  assert.ok(bug.score > 0.2 && bug.score < 0.6, `30-day-old bug decays to about half: ${bug.score}`);

  // A lone match scores its decay weight exactly.
  const only = store.search('tenant');
  assert.equal(only.length, 1);
  assert.equal(only[0]!.score, 1);

  // Large store: same contract.
  for (let i = 0; i < 40; i++) store.addFinding('big', `filler ${i} about billing`, { type: 'decision' });
  store.addFinding('big', 'kafka consumer lag spikes', { type: 'decision' });
  const k = store.search('kafka lag');
  assert.equal(k[0]!.score, 1);
});

test('an unreadable lock respects the writer timeout', () => {
  const path = join(tempDir(), 'tasks.md');
  mkdirSync(path + '.lock');
  assert.throws(() => withLock(path, () => {}, { timeoutMs: 30 }), invalid('LOCKED'));
});
