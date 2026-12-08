// Run through npm run test:package so the installer is the same npm that packed the archive.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = mkdtempSync(join(tmpdir(), 'verdigris package '));
const prefix = join(root, 'installed tools');
const windows = process.platform === 'win32';
const bin = windows ? prefix : join(prefix, 'bin');
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PATH|NODE_PATH)$/i.test(key)));
Object.assign(env, { PATH: [bin, process.env.PATH].join(delimiter), VERDIGRIS_HOME: join(root, 'store') });
const command = windows ? 'cmd.exe' : join(bin, 'vg');
const args = windows ? ['/d', '/c', 'vg.cmd'] : [];
const options = { cwd: root, env, encoding: 'utf8' };
const vg = (...words) => execFileSync(command, [...args, ...words], options).trim();

try {
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--pack-destination', root], { stdio: 'pipe' });
  const [archive] = readdirSync(root).filter(file => file.endsWith('.tgz'));
  execFileSync(process.execPath, [process.env.npm_execpath, 'install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', join(root, archive)], { cwd: root });

  assert.equal(vg('--version'), version);
  const finding = JSON.parse(vg('add-finding', 'sample', 'quartz', '--json'));
  assert.equal(JSON.parse(vg('search', 'quartz', '--json'))[0].id, finding.id);

  const client = new Client({ name: 'package-check', version });
  try {
    await client.connect(new StdioClientTransport({ command, args: [...args, 'mcp'], cwd: root, env }));
    const { tools } = await client.listTools();
    assert.ok(tools.some(tool => tool.name === 'search_knowledge'));
    console.log('Installed MCP server listed %d tools.', tools.length);
  } finally { await client.close(); }

  const web = spawn(command, [...args, 'web', '--port', '0', '--no-open', '--json'], { ...options, stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(web, 'close');
  const lines = createInterface({ input: web.stdout });
  try {
    const startup = once(lines, 'line', { signal: AbortSignal.timeout(15000) });
    const [line] = await Promise.race([startup, closed.then(() => { throw new Error('Viewer exited before startup'); })]);
    const { url } = JSON.parse(line);
    for (const file of ['/', '/app.js', '/tokens.css']) {
      const response = await fetch(new URL(file, url), { signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200, file);
      assert.ok((await response.text()).length, file);
    }
  } finally {
    lines.close();
    if (web.exitCode === null && web.signalCode === null && web.pid) {
      if (windows) execFileSync('taskkill', ['/pid', String(web.pid), '/t', '/f']);
      else web.kill();
    }
    await closed;
  }
  console.log('Installed vg %s passed CLI, search and viewer checks.', version);
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
