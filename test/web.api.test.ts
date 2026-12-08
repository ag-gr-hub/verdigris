import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The server imports its siblings as .js, so test the compiled output.
const repo = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'vg-api-'));
const build = join(work, 'build');
const root = join(work, 'store');
const ui = join(work, 'ui');
const secretOutside = join(work, 'secret.txt');

interface Handle { url: string; port: number; close(): Promise<void> }
let web: Handle;
let port = 0;
let token = '';

before(async () => {
  execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json', '--outDir', build], { cwd: repo });
  mkdirSync(join(ui, 'img'), { recursive: true });
  writeFileSync(join(ui, 'index.html'), '<!doctype html><title>vg</title><script type="module" src="app.js"></script>');
  writeFileSync(join(ui, 'app.js'), 'export {};\n');
  writeFileSync(join(ui, 'style.css'), 'body{}\n');
  writeFileSync(join(ui, 'img', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(secretOutside, 'outside the ui dir');
  symlinkSync(secretOutside, join(ui, 'leak.txt'));
  const { startWeb } = await import(pathToFileURL(join(build, 'web/server.js')).href);
  web = await startWeb({ port: 0, open: false, root, uiDir: ui });
  const u = new URL(web.url);
  port = Number(u.port);
  token = u.hash.replace('#t=', '');
});

after(async () => {
  await web?.close();
  rmSync(work, { recursive: true, force: true });
});

interface Res { status: number; headers: Record<string, string | string[] | undefined>; text: string; json: any }

function call(method: string, path: string, opts: { body?: unknown; raw?: string; headers?: Record<string, string>; auth?: boolean } = {}): Promise<Res> {
  const headers: Record<string, string> = { Host: `127.0.0.1:${port}`, ...(opts.headers ?? {}) };
  if (opts.auth !== false && path.startsWith('/api')) headers['X-Verdigris-Token'] ??= token;
  let data: string | undefined = opts.raw;
  if (opts.body !== undefined) {
    data = JSON.stringify(opts.body);
    headers['Content-Type'] ??= 'application/json';
  }
  // DELETE carries a body here; without a length Node would not send it as one.
  if (data !== undefined) headers['Content-Length'] ??= String(Buffer.byteLength(data));
  return new Promise((resolvePromise, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = undefined; }
        resolvePromise({ status: res.statusCode!, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

const api = async (method: string, path: string, body?: unknown) => call(method, '/api/' + path, body === undefined ? {} : { body });

test('projects: create, edit summary, rename, archive, export, import, delete and restore', async () => {
  assert.equal((await api('POST', 'projects', { name: 'shop', summary: 'A shop' })).status, 201);
  assert.equal((await api('POST', 'projects', { name: 'shop' })).status, 409);
  assert.equal((await api('POST', 'projects', { name: '../x' })).status, 400);
  const edited = await api('PATCH', 'projects/shop', { summary: 'Sells things' });
  assert.equal(edited.json.summary, 'Sells things\n');
  assert.equal((await api('PATCH', 'projects/shop', {})).status, 400);
  await api('POST', 'findings', { project: 'shop', text: 'Prices are in cents', type: 'decision' });
  const renamed = await api('PATCH', 'projects/shop', { name: 'store' });
  assert.equal(renamed.json.name, 'store');
  assert.equal(renamed.json.findings, 1);

  const exported = await api('GET', 'projects/store/export');
  assert.equal(exported.json.format, 'verdigris-project');
  const imported = await api('POST', 'projects/import', { data: exported.json, as: 'store-copy' });
  assert.equal(imported.status, 201);
  assert.equal(imported.json.findings, 1);
  assert.equal((await api('POST', 'projects/import', { data: exported.json, as: 'store-copy' })).status, 409);
  assert.equal((await api('POST', 'projects/import', { data: { format: 'x' } })).status, 400);
  const big = { ...exported.json, findings: Array.from({ length: 400 }, (_, i) => ({ id: 'f' + i.toString(16).padStart(8, '0'), text: 'x'.repeat(200), status: 'active', created: '2026-01-01' })) };
  assert.equal((await api('POST', 'projects/import', { data: big, as: 'big' })).status, 201, 'imports may exceed the normal body limit');

  assert.equal((await api('POST', 'projects/store-copy/archive')).status, 200);
  assert.deepEqual((await api('GET', 'projects?archived=1')).json.map((p: { name: string }) => p.name), ['store-copy']);
  await api('POST', 'projects/store-copy/unarchive');
  assert.equal((await api('DELETE', 'projects/store-copy', { confirm: 'nope' })).status, 400);
  const trashed = await api('DELETE', 'projects/store-copy', { confirm: 'store-copy' });
  assert.equal(trashed.json.kind, 'project');
  assert.ok(!(await api('GET', 'projects')).json.some((p: { name: string }) => p.name === 'store-copy'));
  assert.equal((await api('GET', 'trash')).json[0].id, trashed.json.id);
  await api('POST', `trash/${trashed.json.id}/restore`);
  assert.ok((await api('GET', 'projects')).json.some((p: { name: string }) => p.name === 'store-copy'));
  assert.equal((await api('POST', `trash/${trashed.json.id}/restore`)).status, 404);
});

test('findings: detail with history, pin, remove, reinstate, review queue', async () => {
  const a = (await api('POST', 'findings', { project: 'store', text: 'Cache for 5 minutes' })).json;
  const b = (await api('POST', 'findings', { project: 'store', text: 'Cache for 10 minutes' })).json;
  await api('POST', `findings/store/${a.id}/supersede`, { byId: b.id });
  const detail = await api('GET', `findings/store/${b.id}`);
  assert.deepEqual(detail.json.history.map((f: { id: string }) => f.id), [a.id, b.id]);
  assert.equal((await api('POST', `findings/store/${b.id}/pin`, { pinned: true })).json.pinned, true);
  assert.equal((await api('POST', `findings/store/${b.id}/pin`, { pinned: 'yes' })).status, 400);
  assert.equal((await api('POST', `findings/store/${a.id}/reinstate`)).json.status, 'active');
  await api('POST', `findings/store/${a.id}/contradict`, { otherId: b.id, reason: 'Measured' });
  const queue = (await api('GET', 'review?project=store')).json;
  assert.equal(queue.length, 2);
  assert.equal((await api('GET', 'projects')).json.find((p: { name: string }) => p.name === 'store').review, 2);
  assert.equal((await api('POST', `review/store/${b.id}`, { decision: 'maybe' })).status, 400);
  assert.equal((await api('POST', `review/store/${b.id}`, { decision: 'approve' })).json.status, 'active');
  assert.deepEqual((await api('GET', 'review?project=store')).json, []);
  const removed = await api('DELETE', `findings/store/${a.id}`);
  assert.equal(removed.json.kind, 'finding');
  assert.equal((await api('GET', `findings/store/${a.id}`)).status, 404);
  await api('POST', `trash/${removed.json.id}/restore`);
  assert.equal((await api('GET', `findings/store/${a.id}`)).status, 200);
  assert.equal((await api('GET', 'review?project=nope')).status, 404);
});

test('tasks: edit, reopen, move, remove', async () => {
  const t1 = (await api('POST', 'tasks', { project: 'store', text: 'One' })).json;
  const t2 = (await api('POST', 'tasks', { project: 'store', text: 'Two' })).json;
  assert.equal((await api('PATCH', `tasks/store/${t1.id}`, { text: 'Uno', done: true })).json.done, true);
  assert.equal((await api('PATCH', `tasks/store/${t1.id}`, { done: false })).json.done, false);
  assert.equal((await api('PATCH', `tasks/store/${t1.id}`, {})).status, 400);
  const moved = await api('POST', `tasks/store/${t2.id}/move`, { position: 0 });
  assert.deepEqual(moved.json.map((t: { id: string }) => t.id), [t2.id, t1.id]);
  assert.equal((await api('POST', `tasks/store/${t2.id}/move`, { position: -1 })).status, 400);
  assert.equal((await api('DELETE', `tasks/store/${t2.id}`)).json.kind, 'task');
  assert.equal((await api('GET', 'tasks?project=store')).json.length, 1);
});

test('stats, sessions, config, trash and prune', async () => {
  const stats = (await api('GET', 'stats')).json;
  assert.ok(stats.findings.total >= 2);
  assert.ok(Array.isArray((await api('GET', 'sessions')).json));
  const config = (await api('GET', 'config')).json;
  assert.equal(config.values.retentionDays, 30);
  assert.match(config.keys.retentionDays, /trash/);
  assert.equal((await api('PATCH', 'config', { retentionDays: 9, 'hook.maxResults': 2 })).json.values.hook.maxResults, 2);
  assert.equal((await api('PATCH', 'config', { retentionDays: 'soon' })).status, 400);
  assert.equal((await api('PATCH', 'config', { bogus: 1 })).status, 400);
  assert.equal((await api('PATCH', 'config', { retentionDays: null })).json.values.retentionDays, 30);
  assert.deepEqual((await api('POST', 'prune')).json, { trash: 0, sessions: 0 });
  const preview = (await api('POST', 'maintain', { apply: false })).json;
  assert.equal(preview.applied, false);
  assert.deepEqual(Object.keys(preview).sort(), ['applied', 'archive', 'expire', 'prune']);
  assert.equal((await api('POST', 'maintain', { apply: true })).json.applied, true);
  assert.equal((await api('POST', 'maintain', { apply: 'yes' })).status, 400);
  assert.ok((await api('DELETE', 'trash')).json.deleted >= 1);
  assert.deepEqual((await api('GET', 'trash')).json, []);
  const notAllowed = await api('PUT', 'stats');
  assert.equal(notAllowed.status, 405);
  assert.match(String(notAllowed.headers.allow), /DELETE/);
});
