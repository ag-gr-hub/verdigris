import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function tempStore() {
  const root = mkdtempSync(join(tmpdir(), 'vg-search-'));
  const store = openStore(root, { now: () => new Date('2026-12-05T12:00:00') });
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, root };
}

test('search finds findings, docs and open tasks', () => {
  const t = tempStore();
  t.store.addProject('web', '# web\n\nNext.js frontend talking to a GraphQL gateway.');
  const f = t.store.addFinding('web', 'GraphQL gateway times out after 30s on large queries', { type: 'pitfall' });
  const task = t.store.addTask('web', 'raise gateway timeout');
  const done = t.store.addTask('web', 'gateway cleanup');
  t.store.completeTask('web', done.id);

  const hits = t.store.search('gateway timeout');
  const ids = hits.map((h) => h.id);
  assert.ok(ids.includes(f.id));
  assert.ok(ids.includes(task.id));
  assert.ok(ids.includes('web/summary.md'));
  assert.ok(!ids.includes(done.id), 'completed tasks are not indexed');
  const fh = hits.find((h) => h.id === f.id)!;
  assert.equal(fh.kind, 'finding');
  assert.equal(fh.type, 'pitfall');
  assert.equal(fh.created, '2026-12-05');
  assert.ok(fh.score > 0);
  assert.ok(existsSync(join(t.root, '.index.db')));
});

test('stemming and prefix matching', () => {
  const t = tempStore();
  t.store.addFinding('a', 'Migrations must run before seeding');
  assert.equal(t.store.search('migration').length, 1);
  assert.equal(t.store.search('seed').length, 1);
});

test('hostile queries do not throw', () => {
  const t = tempStore();
  t.store.addFinding('a', 'quotes " and stars * and parens ( )');
  for (const q of ['"', 'NEAR(', 'a AND', '*', 'stars OR', '-- drop', '()', 'title:x', '"unterminated']) {
    assert.doesNotThrow(() => t.store.search(q), q);
  }
  assert.deepEqual(t.store.search('   '), []);
});

test('search on a missing store returns nothing and creates nothing', () => {
  const root = join(tmpdir(), `vg-missing-${process.pid}`);
  const s = openStore(root);
  assert.deepEqual(s.search('anything'), []);
  assert.ok(!existsSync(root));
});

test('filters: project, type, status, history', () => {
  const t = tempStore();
  const a = t.store.addFinding('one', 'cache invalidation bug in redis layer', { type: 'bug' });
  const b = t.store.addFinding('one', 'redis cache keys use a version prefix', { type: 'decision' });
  const c = t.store.addFinding('two', 'redis is only used for sessions', { type: 'context' });
  const d = t.store.addFinding('one', 'redis eviction retracted note', { type: 'context' });
  t.store.supersede('one', a.id, b.id);
  t.store.retract('one', d.id, 'wrong');

  const ids = (opts = {}) => t.store.search('redis', opts).map((h) => h.id).sort();
  assert.deepEqual(ids(), [b.id, c.id].sort());
  assert.deepEqual(ids({ project: 'two' }), [c.id]);
  assert.deepEqual(ids({ type: 'decision' }), [b.id]);
  assert.deepEqual(ids({ includeHistory: true }), [a.id, b.id, c.id, d.id].sort());
  assert.deepEqual(ids({ status: 'superseded' }), [a.id]);
  assert.equal(t.store.search('redis', { limit: 1 }).length, 1);
});

test('index follows hand edits to the markdown without reindex', () => {
  const t = tempStore();
  t.store.addFinding('a', 'first entry about kafka');
  assert.equal(t.store.search('zookeeper').length, 0);
  appendFileSync(join(t.root, 'a', 'FINDINGS.md'), '- zookeeper is gone in kraft mode\n');
  const hits = t.store.search('zookeeper');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.snippet, 'zookeeper is gone in kraft mode');
});

test('older findings rank lower unless they are decisions', () => {
  const t = tempStore();
  t.store.addProject('a');
  writeFileSync(join(t.root, 'a', 'FINDINGS.md'), [
    '# a findings', '',
    '## 2024-01-01', '',
    '- [bug] webpack build flakes on node upgrade <!-- id:f00000001 status:active -->',
    '- [decision] webpack stays pinned for node builds <!-- id:f00000002 status:active -->',
    '',
    '## 2026-12-04', '',
    '- [bug] webpack build flakes again on node upgrade <!-- id:f00000003 status:active -->',
    '',
  ].join('\n'));
  const hits = t.store.search('webpack build node upgrade');
  const score = (id: string) => hits.find((h) => h.id === id)!.score;
  assert.ok(score('f00000003') > score('f00000001') * 10);
  assert.ok(score('f00000002') > score('f00000001'));
});

test('corrupt index is rebuilt', () => {
  const t = tempStore();
  t.store.addFinding('a', 'postgres vacuum settings');
  t.store.close();
  writeFileSync(join(t.root, '.index.db'), 'not a database');
  const s2 = openStore(t.root);
  try {
    assert.equal(s2.search('vacuum').length, 1);
    s2.reindex();
    assert.equal(s2.search('vacuum').length, 1);
  } finally { s2.close(); }
});

test('long summaries come back as a short snippet', () => {
  const t = tempStore();
  t.store.addProject('a', `# a\n\n${'filler words here. '.repeat(60)} The deploy target is fly.io. ${'more filler. '.repeat(60)}`);
  const hit = t.store.search('deploy fly')[0]!;
  assert.equal(hit.kind, 'doc');
  assert.ok(hit.snippet.length < 400);
  assert.match(hit.snippet, /deploy/);
});

test('deleted projects drop out of the index; reindex matches incremental state', () => {
  const t = tempStore();
  t.store.addFinding('keep', 'shared term elasticsearch');
  t.store.addFinding('gone', 'shared term elasticsearch too');
  assert.equal(t.store.search('elasticsearch').length, 2);
  rmSync(join(t.root, 'gone'), { recursive: true, force: true });
  assert.deepEqual(t.store.search('elasticsearch').map((h) => h.project), ['keep']);
  t.store.reindex();
  assert.deepEqual(t.store.search('elasticsearch').map((h) => h.project), ['keep']);
});
