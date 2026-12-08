// Duplicate and near-duplicate findings: identical ones are refused with the existing id,
// ones that read the same are refused with the close findings unless forced or recorded as
// a replacement, and imports leave out identical ones and report close ones.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStore } from '../src/core/store.ts';
import { compare, nearDuplicates } from '../src/core/similar.ts';

const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const work = mkdtempSync(join(tmpdir(), 'vg-dup-'));
const stores: ReturnType<typeof openStore>[] = [];
after(() => {
  for (const store of stores) store.close();
  rmSync(work, { recursive: true, force: true });
});
mkdirSync(join(work, 'home'));
const env = (root: string) => ({ ...process.env, VERDIGRIS_HOME: root, HOME: join(work, 'home'), USERPROFILE: join(work, 'home'), NODE_NO_WARNINGS: '1', NO_COLOR: '1' });
const vg = (root: string, args: string[]) =>
  spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', main, ...args], { env: env(root), encoding: 'utf8', cwd: work });

function fresh(name: string) {
  const root = join(work, name);
  const store = openStore(root);
  stores.push(store);
  store.addProject('billing');
  const webhooks = store.addFinding('billing', 'Webhooks are retried for three days.', { type: 'pitfall' });
  return { root, store, webhooks };
}

const fixture: { pairs: { same: boolean; a: string; b: string; note?: string }[] } =
  JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/near-duplicates.json'), 'utf8'));

test('near-duplicate detection has no false positives on the fixture', (t) => {
  let caught = 0, missed = 0;
  const wrong: string[] = [];
  for (const p of fixture.pairs) {
    const { near } = compare(p.a, p.b);
    assert.equal(compare(p.b, p.a).near, near, 'symmetric: ' + p.a);
    if (!p.same && near) wrong.push(`${p.a} | ${p.b}`);
    if (p.same) near ? caught++ : missed++;
  }
  assert.deepEqual(wrong, []);
  // Every distinct text against every other, apart from the pairs labelled the same.
  const same = new Set(fixture.pairs.filter((p) => p.same).flatMap((p) => [p.a + '\0' + p.b, p.b + '\0' + p.a]));
  const texts = [...new Set(fixture.pairs.flatMap((p) => [p.a, p.b]))];
  let pairs = 0;
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      if (same.has(texts[i] + '\0' + texts[j])) continue;
      pairs++;
      if (compare(texts[i]!, texts[j]!).near) wrong.push(`${texts[i]} | ${texts[j]}`);
    }
  }
  assert.deepEqual(wrong, []);
  const distinct = fixture.pairs.filter((p) => !p.same).length;
  t.diagnostic(`caught ${caught} of ${caught + missed} labelled duplicates; 0 false positives in ${distinct} labelled distinct pairs and ${pairs} unlabelled pairs`);
  // Rewordings are not expected to be caught; everything else mostly is.
  const plain = fixture.pairs.filter((p) => p.same && !p.note);
  assert.ok(plain.filter((p) => compare(p.a, p.b).near).length / plain.length >= 0.9);
});

test('the guards keep apart findings that differ where it matters', () => {
  const base = 'Run the database migrations before starting the API server';
  assert.equal(compare(base, 'run database migrations before starting the API server.').near, true);
  for (const other of [
    'Run the database migrations after starting the API server',
    'Do not run the database migrations before starting the API server',
    'Run the database migrations before starting the web server',
    'Run the database migrations 2 minutes before starting the API server',
    'Run the database migrations before starting the API server on Windows',
  ]) assert.equal(compare(base, other).near, false, other);
  assert.equal(compare('Use HTTP for the callback URL', 'Use HTTPS for the callback URL').near, false);
  assert.equal(compare('Fees are per invoice, not per client', 'Fees are per client, not per invoice').near, false);
  assert.equal(compare('Use git', 'use git!').near, true, 'identical after normalising');
  assert.equal(compare('Use git now', 'Use git today').near, false);
  assert.deepEqual(nearDuplicates('x', []), []);
});

test('adding refuses an identical finding and one that reads the same', () => {
  const { store, webhooks } = fresh('core');
  assert.throws(() => store.addFinding('billing', '  webhooks are RETRIED for three days '), (e: any) =>
    e.code === 'CONFLICT' && e.details.duplicate === webhooks.id && e.message.includes(webhooks.id));
  assert.throws(() => store.addFinding('billing', 'Webhooks are retried for three days', { force: true }), (e: any) => e.details.duplicate === webhooks.id,
    'force does not apply to identical findings');
  assert.throws(() => store.addFinding('billing', 'Webhooks get retried for three days'), (e: any) =>
    e.code === 'CONFLICT' && e.details.similar[0].id === webhooks.id && e.details.similar[0].text === webhooks.text);
  assert.equal(store.getFindings('billing').length, 1);
  const forced = store.addFinding('billing', 'Webhooks get retried for three days', { force: true });
  assert.equal(store.getFindings('billing').length, 2);
  store.removeFinding('billing', forced.id);
  const replacement = store.addFinding('billing', 'Webhooks get retried for three days', { supersedes: webhooks.id });
  assert.equal(store.getFinding('billing', webhooks.id)!.status, 'superseded');
  assert.equal(store.getFinding('billing', webhooks.id)!.supersededBy, replacement.id);
  // Findings no longer in use do not count.
  store.retract('billing', replacement.id, 'wrong');
  store.addFinding('billing', 'Webhooks are retried for three days.');
  assert.throws(() => store.addFinding('billing', 'Something new', { supersedes: replacement.id }), /retracted/);
  assert.throws(() => store.addFinding('billing', 'Something new', { supersedes: 'f00000000' }), (e: any) => e.code === 'NOT_FOUND');
  // Different projects never clash.
  store.addProject('ingest');
  store.addFinding('ingest', 'Webhooks are retried for three days.');
});

test('the CLI refuses with the id, and offers --force and --supersedes', () => {
  const { root, store, webhooks } = fresh('cli');
  const exact = vg(root, ['add-finding', 'billing', 'Webhooks are retried for three days', '--json']);
  assert.equal(exact.status, 5);
  const err = JSON.parse(exact.stderr).error;
  assert.equal(err.duplicate, webhooks.id);
  assert.match(err.message, new RegExp(webhooks.id));
  const near = vg(root, ['add-finding', 'billing', 'Webhooks get retried for three days']);
  assert.equal(near.status, 5);
  assert.match(near.stderr, new RegExp(`${webhooks.id}  Webhooks are retried for three days\\.\\n.*--force.*--supersedes ${webhooks.id}`, 's'));
  const nearJson = JSON.parse(vg(root, ['add-finding', 'billing', 'Webhooks get retried for three days', '--json']).stderr);
  assert.equal(nearJson.error.similar[0].id, webhooks.id);
  assert.equal(vg(root, ['add-finding', 'billing', 'Webhooks get retried for three days', '--force']).status, 0);
  const other = vg(root, ['add-finding', 'billing', 'Webhooks got retried for three days', '--supersedes', webhooks.id, '--json']);
  assert.equal(other.status, 5, 'still close to the forced one');
  store.removeFinding('billing', store.getFindings('billing').find((f) => f.text.startsWith('Webhooks get'))!.id);
  const replaced = vg(root, ['add-finding', 'billing', 'Webhooks get retried for three days', '--supersedes', webhooks.id]);
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.equal(store.getFinding('billing', webhooks.id)!.status, 'superseded');
});

test('imports leave out identical findings and report close ones', () => {
  const { root, store, webhooks } = fresh('import');
  const refunds = store.addFinding('billing', 'Refunds above 1000 need a second approver', { type: 'decision' });
  const data = {
    format: 'verdigris-project', version: 1, project: 'billing', summary: '',
    findings: [
      { id: 'f11111111', project: 'billing', text: 'webhooks are retried for three days', status: 'active', created: '2026-01-01' },
      { id: 'f22222222', project: 'billing', text: 'Refunds above 1000 needs the second approver', status: 'active', created: '2026-01-02', contradicts: ['f11111111'] },
      { id: 'f33333333', project: 'billing', text: 'Old wording about webhooks', status: 'superseded', supersededBy: 'f11111111', created: '2025-12-01' },
      { id: 'f44444444', project: 'billing', text: 'Something entirely new', status: 'active', created: '2026-01-03' },
      { id: 'f55555555', project: 'billing', text: 'Something entirely new!', status: 'active', created: '2026-01-04' },
    ],
    tasks: [],
  };
  const r = store.importProject(data, { merge: true });
  assert.deepEqual(r.duplicates, [{ id: 'f11111111', existing: webhooks.id }, { id: 'f55555555', existing: 'f44444444' }]);
  assert.deepEqual(r.similar, [{ id: 'f22222222', existing: refunds.id }]);
  assert.equal(r.findings, 3);
  // Links to a left-out finding point at the one kept.
  assert.equal(store.getFinding('billing', 'f33333333')!.supersededBy, webhooks.id);
  assert.deepEqual(store.getFinding('billing', 'f22222222')!.contradicts, [webhooks.id]);
  // Importing the same file again changes nothing.
  const again = store.importProject(data, { merge: true });
  assert.equal(again.findings, 0);
  const cli = vg(root, ['project', 'export', 'billing', '--out', join(work, 'billing.json')]);
  assert.equal(cli.status, 0, cli.stderr);
  const copy = JSON.parse(readFileSync(join(work, 'billing.json'), 'utf8'));
  copy.findings = copy.findings.map((f: any, i: number) => ({ ...f, id: 'f9999999' + i }));
  writeFileSync(join(work, 'billing.json'), JSON.stringify(copy));
  const out = vg(root, ['project', 'import', join(work, 'billing.json'), '--merge']);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Left out \d+ findings already there under another id/);
});

test('import-md and project import report close findings', () => {
  const { root } = fresh('md');
  writeFileSync(join(work, 'notes.md'), '- Webhooks get retried for three days\n- A brand new note about settlement\n');
  const preview = vg(root, ['import-md', 'billing', join(work, 'notes.md')]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /1 finding read the same as one already in billing; they will be imported anyway/);
  const json = JSON.parse(vg(root, ['import-md', 'billing', join(work, 'notes.md'), '--json']).stdout);
  assert.equal(json.similar.length, 1);
});

test('MCP add_finding explains how to go on, and the web API returns the close findings', async () => {
  const { root, store, webhooks } = fresh('surfaces');
  const client = new Client({ name: 'dup-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--no-warnings', '--experimental-strip-types', main, 'mcp'], env: env(root) as Record<string, string> });
  try {
    await client.connect(transport);
    const exact = await client.callTool({ name: 'add_finding', arguments: { project: 'billing', text: 'Webhooks are retried for three days' } });
    assert.equal(exact.isError, true);
    assert.match(JSON.stringify(exact.content), new RegExp(webhooks.id));
    const near = await client.callTool({ name: 'add_finding', arguments: { project: 'billing', text: 'Webhooks get retried for three days' } });
    assert.equal(near.isError, true);
    assert.match(JSON.stringify(near.content), /supersedes.*force: true/);
    const replaced = await client.callTool({ name: 'add_finding', arguments: { project: 'billing', text: 'Webhooks get retried for three days', supersedes: webhooks.id } });
    assert.equal(replaced.isError, undefined);
  } finally { await client.close(); }
  assert.equal(store.getFinding('billing', webhooks.id)!.status, 'superseded');

  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'web', '--no-open', '--json'], { env: env(root) });
  try {
    const line = await new Promise<string>((ok, fail) => {
      let out = '';
      child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) ok(out.split('\n')[0]!); });
      child.on('exit', () => fail(new Error('web exited')));
    });
    const u = new URL(JSON.parse(line).url);
    const post = (body: unknown) => fetch(new URL('/api/findings', u), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Verdigris-Token': u.hash.replace('#t=', '') }, body: JSON.stringify(body) });
    const current = store.getFindings('billing').find((f) => f.status === 'active')!;
    const exact = await post({ project: 'billing', text: current.text });
    assert.equal(exact.status, 409);
    assert.equal((await exact.json()).duplicate, current.id);
    const near = await post({ project: 'billing', text: 'Webhooks are retried for three days' });
    assert.equal(near.status, 409);
    assert.equal((await near.json()).similar[0].id, current.id);
    assert.equal((await post({ project: 'billing', text: 'Webhooks are retried for three days', force: true })).status, 201);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
});
