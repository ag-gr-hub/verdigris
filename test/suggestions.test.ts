// Suggested findings: agents propose findings at session end (or any time); they wait in
// the review queue, stay out of search and hooks, and become active only when approved.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStore, parseFindings } from '../src/core/store.ts';
import { planInstall } from '../src/cli/clients.ts';

const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const work = mkdtempSync(join(tmpdir(), 'vg-suggest-'));
const stores: ReturnType<typeof openStore>[] = [];
after(() => {
  for (const store of stores) store.close();
  rmSync(work, { recursive: true, force: true });
});

function fresh(name: string) {
  const root = join(work, name);
  const store = openStore(root);
  stores.push(store);
  store.addProject('billing');
  return { root, store };
}
const env = (root: string) => ({ ...process.env, VERDIGRIS_HOME: root, HOME: join(work, 'home'), USERPROFILE: join(work, 'home'), TMPDIR: join(work, 'tmp'), TEMP: join(work, 'tmp'), TMP: join(work, 'tmp'), NODE_NO_WARNINGS: '1', NO_COLOR: '1' });
mkdirSync(join(work, 'home'), { recursive: true });
mkdirSync(join(work, 'tmp'), { recursive: true });
function vg(root: string, args: string[], input = '') {
  return spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', main, ...args], { env: env(root), input, encoding: 'utf8' });
}

test('suggestions at session end wait for review and stay out of search', () => {
  const { store } = fresh('core');
  const existing = store.addFinding('billing', 'Card retries count against the issuer limit', { type: 'pitfall' });
  const { session } = store.startSession('billing');
  const r = store.endSession(session.id, 'Moved the nightly job.', [
    { text: 'Run the reconciliation at 03:00 UTC', type: 'decision' },
    { text: 'card retries count against the issuer limit.' },
    { text: 'Settlement files can be late on bank holidays' },
  ]);
  assert.equal(r.id, session.id);
  assert.equal(r.suggested.length, 2);
  assert.deepEqual(r.skipped.map(s => [s.reason, s.id]), [['duplicate', existing.id]]);
  for (const f of r.suggested) {
    assert.equal(f.suggested, true);
    assert.equal(f.review, true);
    assert.equal(f.status, 'active');
    assert.equal(f.source, 'session:' + session.id);
  }
  assert.equal(store.listSessions().find(s => s.id === session.id)?.summary, 'Moved the nightly job.');
  assert.deepEqual(store.search('reconciliation', { project: 'billing' }), []);
  assert.deepEqual(store.search('reconciliation', { project: 'billing', includeHistory: true }), []);
  const queue = store.reviewQueue('billing');
  assert.deepEqual(queue.map(i => i.reasons), [['suggested'], ['suggested']]);

  const [decision, holidays] = r.suggested;
  assert.throws(() => store.setPinned('billing', decision!.id, true), /suggestion; approve it/);
  const kept = store.resolveReview('billing', decision!.id, 'approve');
  assert.equal(kept.suggested, undefined);
  assert.equal(kept.review, undefined);
  assert.equal(store.search('reconciliation', { project: 'billing' })[0]?.id, decision!.id);
  const rejected = store.resolveReview('billing', holidays!.id, 'reject', 'Not true');
  assert.equal(rejected.status, 'retracted');
  assert.equal(rejected.suggested, undefined);
  assert.deepEqual(store.reviewQueue('billing'), []);
});

test('a bad suggestion changes nothing, and suggestions survive export and the file format', () => {
  const { root, store } = fresh('atomic');
  const { session } = store.startSession('billing');
  assert.throws(() => store.endSession(session.id, 'Done.', [{ text: 'Fine' }, { text: '  ' }]), /suggestion 2/);
  assert.throws(() => store.endSession(session.id, 'Done.', [{ text: 'x', type: 'opinion' as never }]), /unknown finding type/);
  assert.throws(() => store.endSession(session.id, 'Done.', [{ text: 'x', project: 'nope' }]), /nope/);
  assert.throws(() => store.endSession(session.id, 'Done.', Array.from({ length: 21 }, (_, i) => ({ text: 'n' + i }))), /at most 20/);
  assert.equal(store.listSessions()[0]?.ended, undefined);
  assert.equal(store.getFindings('billing').length, 0);

  const none = store.startSession();
  assert.throws(() => store.endSession(none.session.id, 'Done.', [{ text: 'No project' }]), /name a project/);

  const r = store.suggestFindings([{ text: 'Webhooks retry for three days', type: 'context' }, { text: 'Webhooks retry for three days' }], { project: 'billing', source: 'agent' });
  assert.equal(r.suggested.length, 1);
  assert.equal(r.skipped.length, 1);
  const line = readFileSync(join(root, 'billing', 'FINDINGS.md'), 'utf8').split('\n').find(l => l.includes('Webhooks'))!;
  assert.match(line, /review:pending suggested:1/);
  assert.equal(parseFindings('billing', line)[0]?.finding.suggested, true);

  const data = store.exportProject('billing');
  store.importProject(data, { as: 'copy' });
  assert.equal(store.getFindings('copy')[0]?.suggested, true);
  assert.deepEqual(store.search('webhooks'), []);
});

test('the CLI suggests at session end and on its own', () => {
  const { root, store } = fresh('cli');
  const { session } = store.startSession('billing');
  const r = vg(root, ['session', 'end', session.id, 'Done.', '--suggest', '[pitfall] Refunds above 1,000 need a second approver', '--suggest', 'Use the sandbox key for tests']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Suggested 2 findings for review/);
  assert.match(r.stdout, /pitfall, suggested\s+Refunds above 1,000/);
  const one = vg(root, ['suggest', 'billing', 'Statements close on the 25th', '--type', 'context', '--json']);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(JSON.parse(one.stdout).suggested[0].type, 'context');
  const review = vg(root, ['review', 'billing']);
  assert.equal(review.stdout.match(/\bsuggested$/gm)?.length, 3);
  const bad = vg(root, ['suggest', 'nope', 'x']);
  assert.notEqual(bad.status, 0);
});

test('MCP session_end and suggest_findings queue suggestions', async () => {
  const { root, store } = fresh('mcp');
  const { session } = store.startSession('billing');
  const client = new Client({ name: 'suggest-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--no-warnings', '--experimental-strip-types', main, 'mcp'], env: env(root) as Record<string, string> });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const end = tools.find(t => t.name === 'session_end')!;
    assert.ok('suggestions' in (end.inputSchema.properties ?? {}));
    assert.match(end.description!, /review queue/);
    assert.ok(tools.some(t => t.name === 'suggest_findings'));
    const ended = await client.callTool({ name: 'session_end', arguments: { id: session.id, summary: 'Done.', suggestions: [{ text: 'Invoices lock after export', type: 'decision' }] } });
    assert.equal(ended.isError, undefined);
    assert.equal(JSON.parse((ended.content as { text: string }[])[0]!.text).suggested[0].suggested, true);
    const more = await client.callTool({ name: 'suggest_findings', arguments: { project: 'billing', suggestions: [{ text: 'Exports are UTF-8 with a BOM' }] } });
    assert.equal(JSON.parse((more.content as { text: string }[])[0]!.text).suggested.length, 1);
    const search = await client.callTool({ name: 'search_knowledge', arguments: { query: 'invoices export' } });
    assert.equal((search.content as { text: string }[])[0]!.text, '[]');
    const tooMany = await client.callTool({ name: 'suggest_findings', arguments: { project: 'billing', suggestions: Array.from({ length: 21 }, (_, i) => ({ text: 's' + i })) } });
    assert.equal(tooMany.isError, true);
  } finally { await client.close(); }
  assert.equal(store.reviewQueue('billing').length, 2);
});

test('the web API takes suggestions', async () => {
  const { root, store } = fresh('web');
  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'web', '--no-open', '--json'], { env: env(root) });
  try {
    const line = await new Promise<string>((ok, fail) => {
      let out = '';
      child.stdout.on('data', d => { out += d; if (out.includes('\n')) ok(out.split('\n')[0]!); });
      child.on('exit', () => fail(new Error('web exited')));
    });
    const { url } = JSON.parse(line);
    const u = new URL(url);
    const token = u.hash.replace('#t=', '');
    const post = (body: unknown) => fetch(new URL('/api/suggestions', u), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Verdigris-Token': token }, body: JSON.stringify(body) });
    const res = await post({ project: 'billing', suggestions: [{ text: 'Bank files use CP1252', type: 'pitfall' }] });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).suggested[0].source, 'web');
    assert.equal((await post({ project: 'billing', suggestions: 'no' })).status, 400);
    assert.equal((await post({ project: 'billing', suggestions: [{ text: 'x', type: 'opinion' }] })).status, 400);
    const tooMany = await post({ project: 'billing', suggestions: Array.from({ length: 21 }, (_, i) => ({ text: `Note ${i}` })) });
    assert.equal(tooMany.status, 400);
    assert.match((await tooMany.json()).error, /at most 20 entries/);
    const paths = await fetch(new URL('/api/findings', u), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Verdigris-Token': token }, body: JSON.stringify({ project: 'billing', text: 'Many paths', paths: Array(21).fill('a.md') }) });
    assert.equal(paths.status, 400);
    assert.match((await paths.json()).error, /paths lists at most 20 entries/);
    const review = await fetch(new URL('/api/review?project=billing', u), { headers: { 'X-Verdigris-Token': token } });
    assert.deepEqual((await review.json()).map((i: { reasons: string[] }) => i.reasons), [['suggested']]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
  assert.equal(store.getFindings('billing')[0]?.suggested, true);
});

test('the stop hook asks once per host session, and only in a known project', () => {
  const { root, store } = fresh('hook');
  const stop = (o: object) => vg(root, ['hook', 'stop'], JSON.stringify({ hook_event_name: 'Stop', ...o }));
  const first = stop({ cwd: String.raw`C:\work space\billing`, session_id: 'host-1', stop_hook_active: false });
  assert.equal(first.status, 0);
  const reply = JSON.parse(first.stdout);
  assert.equal(reply.decision, 'block');
  assert.match(reply.reason, /"billing".*suggest_findings/s);
  assert.equal(stop({ cwd: '/work/billing', session_id: 'host-1' }).stdout, '');
  assert.equal(stop({ cwd: '/work/billing', session_id: 'host-2', stop_hook_active: true }).stdout, '');
  assert.equal(stop({ cwd: '/work/other', session_id: 'host-3' }).stdout, '');
  assert.equal(stop({ cwd: '/work/billing' }).stdout, '');
  const garbage = vg(root, ['hook', 'stop'], 'not json');
  assert.equal(garbage.status, 0);
  assert.equal(garbage.stdout, '');
  // The prompt hook does not surface suggestions either.
  store.suggestFindings([{ text: 'Settlement retries back off for an hour' }], { project: 'billing' });
  const prompt = vg(root, ['hook', 'prompt'], JSON.stringify({ cwd: '/work/billing', prompt: 'how do settlement retries back off' }));
  assert.equal(prompt.stdout, '');
});

test('install --capture adds the stop hook only where it is supported', () => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(work, 'proj-'));
  process.chdir(dir);
  try {
    const events = (capture: boolean) => {
      const { changes } = planInstall('claude', 'project', false, capture);
      const settings = changes.find(c => c.file.endsWith('settings.json'))!;
      const data: Record<string, unknown> = {};
      (settings as { edit: (d: Record<string, unknown>, f: string) => void }).edit(data, settings.file);
      return Object.keys(data.hooks as object);
    };
    assert.deepEqual(events(false), ['UserPromptSubmit', 'SessionStart']);
    assert.deepEqual(events(true), ['UserPromptSubmit', 'SessionStart', 'Stop']);
    assert.match(planInstall('codex', 'project', false, true).notes.join(' '), /--capture adds nothing/);
  } finally { process.chdir(cwd); }
  const r = execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'install', 'claude', '--capture', '--json'], { cwd: dir, env: env(join(work, 'unused')), encoding: 'utf8' });
  assert.match(r, /verdigris hook stop/);
});
