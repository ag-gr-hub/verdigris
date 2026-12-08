import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, symlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The server imports its siblings as .js, so test the compiled output.
const repo = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'vg-web-'));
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

test('prints a loopback URL with a token fragment', () => {
  assert.match(web.url, /^http:\/\/127\.0\.0\.1:\d+\/#t=[A-Za-z0-9_-]{32}$/);
});

test('static files: content types, security headers, no token needed', async () => {
  const index = await call('GET', '/');
  assert.equal(index.status, 200);
  assert.match(String(index.headers['content-type']), /^text\/html/);
  assert.match(String(index.headers['content-security-policy']), /default-src 'self'/);
  assert.doesNotMatch(String(index.headers['content-security-policy']), /unsafe-inline/);
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  assert.equal(index.headers['referrer-policy'], 'no-referrer');
  assert.match(String((await call('GET', '/app.js')).headers['content-type']), /^text\/javascript/);
  assert.match(String((await call('GET', '/style.css')).headers['content-type']), /^text\/css/);
  assert.equal((await call('GET', '/img/logo.svg')).headers['content-type'], 'image/svg+xml');
  const head = await call('HEAD', '/app.js');
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.equal((await call('GET', '/missing.js')).status, 404);
  assert.equal((await call('POST', '/index.html', { body: {} })).status, 405);
});

test('static files: no directory traversal', async () => {
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/img/%2e%2e/%2e%2e/secret.txt', '/..%2fsecret.txt',
    '/%5c..%5csecret.txt', '/leak.txt', '/img', '/%00', '/%E0%A4%A']) {
    const r = await call('GET', p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.doesNotMatch(r.text, /outside the ui dir/);
    assert.doesNotMatch(r.text, new RegExp(work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('api requires the token, compared exactly', async () => {
  assert.equal((await call('GET', '/api/projects', { auth: false })).status, 401);
  assert.equal((await call('GET', '/api/projects', { headers: { 'X-Verdigris-Token': 'wrong' } })).status, 401);
  assert.equal((await call('GET', '/api/projects', { headers: { 'X-Verdigris-Token': token.slice(0, -1) } })).status, 401);
  assert.equal((await call('GET', `/api/projects?t=${token}`, { auth: false })).status, 401, 'no query-string token');
  const r = await call('GET', '/api/projects');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.json, []);
  assert.deepEqual((await call('GET', '/api/projects', { auth: false })).json, { error: 'missing or invalid token: open the URL printed by vg web' });
});

test('host header must be the loopback address with our port', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, `127.0.0.1:${port + 1}`, '127.0.0.1', `[::1]:${port}`]) {
    assert.equal((await call('GET', '/', { headers: { Host: host } })).status, 403, host);
    assert.equal((await call('GET', '/api/projects', { headers: { Host: host } })).status, 403, host);
  }
  assert.equal((await call('GET', '/', { headers: { Host: `localhost:${port}` } })).status, 200);
});

test('mutations need JSON and a matching origin when one is sent', async () => {
  const body = { project: 'origins', text: 'origin check' };
  assert.equal((await call('POST', '/api/findings', { raw: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await call('POST', '/api/findings', { raw: 'project=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await call('POST', '/api/findings', { body, headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await call('POST', '/api/findings', { body, headers: { Origin: `http://127.0.0.1:${port + 1}` } })).status, 403);
  assert.equal((await call('POST', '/api/findings', { body, headers: { Origin: 'null' } })).status, 403);
  assert.equal((await call('POST', '/api/findings', { body, headers: { Origin: `http://localhost:${port}` } })).status, 201);
  assert.equal((await call('POST', '/api/findings', { body: { ...body, text: 'origin check without a header' } })).status, 201, 'no Origin header is fine');
  assert.equal((await call('POST', '/api/findings', { raw: '{not json', headers: { 'Content-Type': 'application/json' } })).status, 400);
});

test('body limit is 64 KB', async () => {
  const big = { project: 'big', text: 'x'.repeat(70 * 1024) };
  const r = await call('POST', '/api/findings', { body: big });
  assert.equal(r.status, 413);
  assert.deepEqual(r.json, { error: 'request body too large' });
  const near = await call('POST', '/api/findings', { body: { project: 'big', text: 'y'.repeat(9000) } });
  assert.equal(near.status, 400, 'under the body limit but over the text cap');
  assert.match(near.json.error, /8000/);
});

test('findings endpoints', async () => {
  const add = await call('POST', '/api/findings', { body: { project: 'app', text: 'cache warms on deploy', type: 'pattern' } });
  assert.equal(add.status, 201);
  const f = add.json;
  assert.match(f.id, /^f[0-9a-f]{8}$/);
  assert.equal(f.source, 'web');
  const g = (await call('POST', '/api/findings', { body: { project: 'app', text: 'deploys are on Tuesdays' } })).json;

  assert.equal((await call('POST', '/api/findings', { body: { project: '../x', text: 'a' } })).status, 400);
  assert.equal((await call('POST', '/api/findings', { body: { project: 'app', text: 'a', type: 'nope' } })).status, 400);
  assert.equal((await call('POST', '/api/findings', { body: { project: 'app' } })).status, 400);
  assert.equal((await call('POST', '/api/findings', { body: { project: 'app', text: 5 } })).status, 400);
  assert.equal((await call('POST', '/api/findings', { body: [1] })).status, 400);

  const list = (await call('GET', '/api/findings?project=app')).json;
  assert.deepEqual(list.map((x: any) => x.id).sort(), [f.id, g.id].sort());
  assert.deepEqual((await call('GET', '/api/findings?project=app&type=pattern')).json.map((x: any) => x.id), [f.id]);
  const found = (await call('GET', '/api/findings?q=cache%20warm')).json;
  assert.equal(found[0].id, f.id);
  assert.ok(found[0].score > 0 && found[0].score <= 1);
  assert.equal((await call('GET', '/api/findings?project=nope')).status, 404);
  assert.equal((await call('GET', '/api/findings?project=..%2Fx')).status, 400);
  assert.equal((await call('GET', '/api/findings?type=nope')).status, 400);
  assert.equal((await call('GET', '/api/findings?status=nope')).status, 400);
  assert.equal((await call('GET', '/api/findings?limit=0')).status, 400);
  assert.equal((await call('GET', '/api/findings?project=app&limit=1')).json.length, 1);

  const patched = await call('PATCH', `/api/findings/app/${f.id}`, { body: { text: '[decision] literal start', type: null } });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.text, '[decision] literal start');
  assert.equal(patched.json.type, undefined);
  assert.equal(patched.json.id, f.id);
  assert.equal((await call('PATCH', `/api/findings/app/${f.id}`, { body: {} })).status, 400);
  assert.equal((await call('PATCH', '/api/findings/app/f00000000', { body: { text: 'x' } })).status, 404);
  assert.equal((await call('PATCH', `/api/findings/nope/${f.id}`, { body: { text: 'x' } })).status, 404);

  const third = (await call('POST', '/api/findings', { body: { project: 'app', text: 'deploys are on Mondays' } })).json;
  assert.deepEqual((await call('POST', `/api/findings/app/${g.id}/contradict`, { body: { otherId: third.id, reason: 'which day' } })).json, { ok: true });
  assert.equal((await call('POST', `/api/findings/app/${g.id}/supersede`, { body: { byId: third.id } })).status, 200);
  assert.equal((await call('POST', `/api/findings/app/${f.id}/retract`, { body: { reason: 'not true' } })).status, 200);
  assert.equal((await call('POST', `/api/findings/app/${f.id}/retract`, { body: {} })).status, 400);
  assert.equal((await call('POST', `/api/findings/app/${f.id}/supersede`, { body: { byId: 'f00000000' } })).status, 404);
  assert.equal((await call('GET', `/api/findings/app/${f.id}/supersede`)).status, 405);

  const visible = (await call('GET', '/api/findings?project=app')).json.map((x: any) => x.id);
  assert.deepEqual(visible, [third.id]);
  const all = (await call('GET', '/api/findings?project=app&history=1')).json;
  assert.equal(all.length, 3);
  assert.deepEqual((await call('GET', '/api/findings?project=app&status=retracted')).json.map((x: any) => x.id), [f.id]);
});

test('tasks endpoints', async () => {
  const t = await call('POST', '/api/tasks', { body: { project: 'work', text: 'write the docs' } });
  assert.equal(t.status, 201);
  assert.equal((await call('POST', '/api/tasks', { body: { project: 'work', text: '' } })).status, 400);
  assert.deepEqual((await call('POST', `/api/tasks/work/${t.json.id}/done`, { body: {} })).json, { ok: true });
  assert.equal((await call('POST', '/api/tasks/work/t00000000/done', { body: {} })).status, 404);
  const list = (await call('GET', '/api/tasks?project=work')).json;
  assert.equal(list[0].done, true);
  assert.ok((await call('GET', '/api/tasks')).json.some((x: any) => x.id === t.json.id));
  assert.equal((await call('GET', '/api/tasks?project=nope')).status, 404);
});

test('projects and graph endpoints', async () => {
  await call('POST', '/api/findings', { body: { project: 'graphy', text: 'kafka consumer lag' } });
  await call('POST', '/api/findings', { body: { project: 'other', text: 'kafka topic retention' } });
  const projects = (await call('GET', '/api/projects')).json;
  const graphy = projects.find((p: any) => p.name === 'graphy');
  assert.deepEqual(Object.keys(graphy).sort(), ['doneTasks', 'findings', 'name', 'openTasks', 'pinned', 'repo', 'review', 'summary']);
  assert.equal(graphy.findings, 1);
  const g = (await call('GET', '/api/graph')).json;
  assert.ok(g.nodes.some((n: any) => n.id === 'term:kafka'));
  assert.ok(g.edges.some((e: any) => e.kind === 'shares'));
});

test('unknown endpoints and errors carry no paths', async () => {
  const r = await call('GET', '/api/nope');
  assert.equal(r.status, 404);
  assert.deepEqual(Object.keys(r.json), ['error']);
  mkdirSync(join(root, 'linked-out'), { recursive: true });
  rmSync(join(root, 'linked-out'), { recursive: true });
  symlinkSync(work, join(root, 'linked-out'), 'junction');
  const e = await call('POST', '/api/findings', { body: { project: 'linked-out', text: 'x' } });
  assert.equal(e.status, 400);
  assert.doesNotMatch(e.text, new RegExp(work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  rmSync(join(root, 'linked-out'));
});

// The store saves by renaming a temporary file over the old one. Each save must reach
// open pages, not only the first: a recursive watch on Linux loses the file after one.
test('event stream reports every atomic save and new project folders', async () => {
  let text = '';
  const req = request({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `127.0.0.1:${port}`, 'X-Verdigris-Token': token } }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
  });
  req.on('error', () => { /* destroyed at the end */ });
  req.end();
  const events = () => text.split('data: changed').length - 1;
  const nextEvent = async (what: string) => {
    const seen = events();
    const until = Date.now() + 3000;
    while (events() === seen) {
      if (Date.now() > until) throw new Error('no change event for ' + what);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    await new Promise((r) => setTimeout(r, 400)); // let the opening notification pass
    const file = join(root, 'app', 'FINDINGS.md');
    for (let i = 0; i < 4; i++) {
      writeFileSync(file + '.swap', `## 2026-01-0${i + 1}\n\n- saved ${i}\n`);
      const wait = nextEvent('save ' + i);
      renameSync(file + '.swap', file);
      await wait;
    }
    mkdirSync(join(root, 'later'));
    await nextEvent('the new folder');
    await new Promise((r) => setTimeout(r, 300));
    const wait = nextEvent('a file in the new folder');
    writeFileSync(join(root, 'later', 'FINDINGS.md'), '## 2026-01-01\n\n- later\n');
    await wait;
  } finally {
    req.destroy();
    rmSync(join(root, 'later'), { recursive: true, force: true });
  }
});

test('event stream reports store changes', async () => {
  const got = await new Promise<string>((resolvePromise, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `127.0.0.1:${port}`, 'X-Verdigris-Token': token } }, (res) => {
      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers['content-type']), /^text\/event-stream/);
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        text += c;
        if (text.includes('data: changed')) { req.destroy(); resolvePromise(text); }
      });
      setTimeout(() => appendFileSync(join(root, 'app', 'FINDINGS.md'), '- edited by hand\n'), 100);
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    setTimeout(() => { req.destroy(); reject(new Error('no change event within 3s')); }, 3000);
    req.end();
  });
  assert.match(got, /data: changed/);

  const viaQuery = await new Promise<number>((resolvePromise) => {
    const req = request({ host: '127.0.0.1', port, path: `/api/events?t=${token}`, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      resolvePromise(res.statusCode!);
      req.destroy();
    });
    req.on('error', () => { /* destroyed */ });
    req.end();
  });
  assert.equal(viaQuery, 401, 'query-string token is rejected for the event stream too');
});
