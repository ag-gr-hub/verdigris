import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test, { after, before } from 'node:test';
import { storeClient, reconnectMessage } from '../src/web/ui/client.js';
import { graphSubset } from '../src/web/ui/graph.js';

test('viewer handles split change events and authentication failures', async () => {
  const requests: string[] = [];
  const client = storeClient('sample', () => requests.push('unauthorized'), (path, options) => {
    assert.equal(options.headers['X-Verdigris-Token'], 'sample');
    requests.push(path);
    if (path !== '/api/events') return new Response(null, { status: 401 });
    return new Response(new ReadableStream({ start(controller) {
      for (const part of [': hello\n\ndata: cha', 'nged\r\n\r', '\ndata: changed\n\n']) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    }}));
  });
  await client.events(new AbortController().signal, () => requests.push('changed'));
  await assert.rejects(client.json('projects'), { message: reconnectMessage });
  assert.deepEqual(requests, ['/api/events','changed','changed','/api/projects','unauthorized']);
});

// The compile runs outside the test's time limit: with other test files compiling
// at the same time it can take far longer than the behaviour under test.
const dir = mkdtempSync(join(tmpdir(), 'verdigris-ui-'));
const build = join(dir, 'build');
before(() => {
  const cwd = resolve(import.meta.dirname, '..');
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  execFileSync(process.execPath, [join(cwd, 'node_modules/typescript/bin/tsc'), '--outDir',build], { cwd });
  cpSync(join(cwd, 'src/web/ui'), join(build,'web/ui'), { recursive:true });
  cpSync(join(cwd, 'assets/brand/tokens.css'), join(build,'web/ui/tokens.css'));
});
after(() => rmSync(dir, { recursive:true, force:true }));

test('web command serves the viewer, accepts authenticated edits and closes on interrupt', { timeout: 30000 }, async t => {
  const bin = join(build, 'cli/main.js');
  const env = { ...process.env, VERDIGRIS_HOME:join(dir,'store'), HOME:dir, NODE_NO_WARNINGS:'1' };
  execFileSync(process.execPath, [bin,'add-project','demo'], { env });
  const child = spawn(process.execPath, [bin,'web','--port','0','--no-open'], { env, stdio:['ignore','pipe','pipe'] });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await closed;
  });
  const lines = createInterface({ input:child.stdout });
  const [line] = await once(lines,'line');
  const url = new URL(line);
  assert.equal(url.hostname,'127.0.0.1');
  const token = new URLSearchParams(url.hash.slice(1)).get('t');
  assert.ok(token);
  const client = storeClient(token, () => assert.fail('unexpected authentication failure'), (path, options) => fetch(new URL(path,url), options));
  const html = await (await fetch(url)).text();
  assert.match(html, /type="module" src=".\/app.js"/);
  assert.doesNotMatch(html, /\s(?:style|onclick)=/i);
  for (const file of ['tokens.css','style.css','app.js','graph.js','client.js']) assert.equal((await fetch(new URL(file,url))).status,200);
  const f = await client.json('findings','POST',{ project:'demo',text:'Journal checkpoint',type:'decision' });
  await client.json('findings/demo/' + f.id,'PATCH',{ text:'Rotate checkpoint' });
  const [row] = await client.json('findings?project=demo&q=checkpoint');
  assert.equal(row.text,'Rotate checkpoint');
  await client.json('findings','POST',{ project:'other',text:'Journal checkpoint' });
  const graph = await client.json('graph');
  const filtered = graphSubset(graph,'demo',true);
  assert.ok(filtered.nodes.some(n => n.kind === 'term'));
  assert.ok(filtered.nodes.every(n => n.project !== 'other'));
  const plain = graphSubset(graph,'demo',false);
  assert.equal(plain.nodes.length,2);
  assert.deepEqual(plain.edges.map(e => e.kind),['in']);
  if (process.platform === 'win32') {
    child.kill();
    await closed;
  } else {
    child.kill('SIGINT');
    assert.deepEqual(await closed, [0, null]);
  }
});
