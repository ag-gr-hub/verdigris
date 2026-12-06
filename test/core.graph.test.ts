import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GRAPH_MAX_NODES, GRAPH_MAX_TERMS, MAX_TEXT, openStore, VerdigrisError } from '../src/core/store.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function tempStore() {
  const root = mkdtempSync(join(tmpdir(), 'vg-graph-'));
  const store = openStore(root, { now: () => new Date('2026-12-05T12:00:00') });
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, root };
}

const code = (c: string) => (e: unknown) => e instanceof VerdigrisError && e.code === c;

test('updateFinding changes text and type, keeps id, date and lifecycle', () => {
  const { store, root } = tempStore();
  const a = store.addFinding('app', 'original text', { type: 'bug', source: 'cli' });
  const b = store.addFinding('app', 'replacement');
  store.supersede('app', a.id, b.id);

  const u = store.updateFinding('app', a.id, { text: 'edited text', type: 'pitfall' });
  assert.equal(u.id, a.id);
  assert.equal(u.text, 'edited text');
  assert.equal(u.type, 'pitfall');
  assert.equal(u.status, 'superseded');
  assert.equal(u.supersededBy, b.id);
  assert.equal(u.created, a.created);
  assert.equal(u.source, 'cli');
  assert.deepEqual(store.getFinding('app', a.id), u);

  const cleared = store.updateFinding('app', a.id, { type: null });
  assert.equal(cleared.type, undefined);
  assert.equal(cleared.text, 'edited text');

  store.retract('app', b.id, 'gone');
  const r = store.updateFinding('app', b.id, { text: 'still retracted' });
  assert.equal(r.status, 'retracted');
  assert.equal(r.reason, 'gone');
  assert.match(readFileSync(join(root, 'app', 'FINDINGS.md'), 'utf8'), /still retracted <!-- id:/);
});

test('updateFinding keeps the literal-prefix and length rules', () => {
  const { store } = tempStore();
  const f = store.addFinding('app', 'plain');
  assert.equal(store.updateFinding('app', f.id, { text: '[decision] literal' }).text, '[decision] literal');
  const back = store.getFinding('app', f.id)!;
  assert.equal(back.text, '[decision] literal');
  assert.equal(back.type, undefined);
  assert.throws(() => store.updateFinding('app', f.id, { text: 'x'.repeat(MAX_TEXT + 1) }), code('INVALID'));
  assert.throws(() => store.updateFinding('app', f.id, { text: '   ' }), code('INVALID'));
  assert.throws(() => store.updateFinding('app', f.id, { type: 'nope' as never }), code('INVALID'));
  assert.throws(() => store.updateFinding('app', 'f00000000', { text: 'x' }), code('NOT_FOUND'));
  assert.throws(() => store.updateFinding('missing', f.id, { text: 'x' }), code('NOT_FOUND'));
  assert.throws(() => store.updateFinding('../x', f.id, { text: 'x' }), code('INVALID'));
});

test('updateFinding on a hand-written line pins its id', () => {
  const { store, root } = tempStore();
  store.addProject('app');
  writeFileSync(join(root, 'app', 'FINDINGS.md'), '# f\n\n## 2026-11-01\n\n- [bug] hand line\n');
  const [f] = store.getFindings('app');
  const u = store.updateFinding('app', f!.id, { text: 'hand line, edited' });
  assert.equal(u.id, f!.id);
  assert.equal(u.created, '2026-11-01');
  assert.equal(store.getFindings('app')[0]!.id, f!.id);
});

test('graph: projects, findings, lifecycle edges and shared terms', () => {
  const { store } = tempStore();
  const a1 = store.addFinding('alpha', 'postgres vacuum runs nightly', { type: 'decision' });
  const a2 = store.addFinding('alpha', 'postgres vacuum runs hourly', { type: 'decision' });
  const a3 = store.addFinding('alpha', 'retry the webhook twice');
  store.supersede('alpha', a1.id, a2.id);
  store.contradict('alpha', a2.id, a3.id, 'conflict');
  store.contradict('alpha', a3.id, a2.id, 'again');
  const b1 = store.addFinding('beta', 'postgres replicas lag behind', { type: 'bug' });
  store.addFinding('gamma', 'nothing in common here');
  store.retract('beta', b1.id, 'wrong');

  const g = store.graph();
  assert.equal(g.truncated, undefined);
  const ids = new Set(g.nodes.map((n) => n.id));
  assert.equal(ids.size, g.nodes.length, 'node ids are unique');
  for (const e of g.edges) assert.ok(ids.has(e.source) && ids.has(e.target), `${e.source} -> ${e.target}`);

  for (const p of ['alpha', 'beta', 'gamma']) assert.ok(ids.has(`project:${p}`));
  const node = (id: string) => g.nodes.find((n) => n.id === id)!;
  assert.equal(node(a1.id).status, 'superseded');
  assert.equal(node(a1.id).type, 'decision');
  assert.equal(node(a1.id).project, 'alpha');
  assert.equal(node(b1.id).status, 'retracted');
  assert.equal(node('project:alpha').weight, 3);

  const edge = (kind: string) => g.edges.filter((e) => e.kind === kind);
  assert.equal(edge('in').length, 5);
  assert.deepEqual(edge('supersedes'), [{ source: a2.id, target: a1.id, kind: 'supersedes' }]);
  assert.equal(edge('contradicts').length, 1, 'contradiction pairs are not duplicated');

  // 'postgres' is in two projects; 'vacuum' only in one; stop words never.
  const terms = g.nodes.filter((n) => n.kind === 'term').map((n) => n.label);
  assert.ok(terms.includes('postgres'));
  assert.ok(!terms.includes('vacuum'));
  assert.ok(!terms.includes('the'));
  assert.equal(node('term:postgres').weight, 6, '3 findings x 2 projects');
  assert.equal(edge('shares').filter((e) => e.target === 'term:postgres').length, 3);
});

test('graph caps nodes, keeps the newest findings and says so', () => {
  const { store, root } = tempStore();
  const per = 1100;
  for (const [p, year] of [['old', 2020], ['new', 2026]] as const) {
    mkdirSync(join(root, p), { recursive: true });
    const lines = [`# ${p}`, '', `## ${year}-01-01`, ''];
    for (let i = 0; i < per; i++) lines.push(`- shared${i % 100} item ${p} ${i}`);
    writeFileSync(join(root, p, 'FINDINGS.md'), `${lines.join('\n')}\n`);
  }
  const g = store.graph();
  assert.equal(g.truncated, true);
  assert.ok(g.nodes.length <= GRAPH_MAX_NODES, String(g.nodes.length));
  const findings = g.nodes.filter((n) => n.kind === 'finding');
  assert.equal(findings.filter((n) => n.project === 'new').length, per, 'all of the newer project kept');
  assert.ok(findings.filter((n) => n.project === 'old').length < per);
  assert.ok(g.nodes.filter((n) => n.kind === 'term').length <= GRAPH_MAX_TERMS);
});

test('graph of an empty or missing store', () => {
  const { store } = tempStore();
  assert.deepEqual(store.graph(), { nodes: [], edges: [] });
  const missing = openStore(join(tmpdir(), `vg-missing-graph-${process.pid}`));
  assert.deepEqual(missing.graph(), { nodes: [], edges: [] });
});

test('failed updates on a missing project create nothing', () => {
  const { store, root } = tempStore();
  store.addProject('real');
  assert.throws(() => store.updateFinding('ghost', 'f00000000', { text: 'x' }), code('NOT_FOUND'));
  assert.throws(() => store.retract('ghost', 'f00000000', 'x'), code('NOT_FOUND'));
  assert.throws(() => store.completeTask('ghost', 't00000000'), code('NOT_FOUND'));
  assert.throws(() => store.endSession('s00000000', 'x'), code('NOT_FOUND'));
  assert.deepEqual(store.listProjects(), ['real']);
  assert.ok(!existsSync(join(root, 'ghost')));
  assert.ok(!existsSync(join(root, '.sessions')));
});

test('graph terms skip filler words and favour widely shared topics', () => {
  const { store } = tempStore();
  store.addFinding('api', 'First run the database migration, never skip it');
  store.addFinding('api', 'You must always back up the database before a migration');
  store.addFinding('web', 'The database migration must run first, always');
  store.addFinding('web', 'Never edit a migration after it shipped');
  store.addFinding('jobs', 'Workers read the database replica');
  store.addFinding('jobs', 'Cron jobs run hourly on the jobs host');

  const g = store.graph();
  const terms = g.nodes.filter((n) => n.kind === 'term');
  const labels = terms.map((n) => n.label);
  for (const filler of ['first', 'must', 'never', 'always', 'the', 'run', 'skip']) {
    assert.ok(!labels.includes(filler), `${filler} should not be a term`);
  }
  assert.ok(labels.includes('database'));
  assert.ok(labels.includes('migration'));
  assert.ok(!labels.includes('jobs'), 'used in one project only');
  assert.ok(labels.every((l) => l.length >= 4));
  // database: 4 findings over 3 projects outranks migration: 4 findings over 2.
  assert.deepEqual(labels.slice(0, 2), ['database', 'migration']);
  assert.equal(terms[0]!.weight, 12);
  assert.equal(terms[1]!.weight, 8);
});
