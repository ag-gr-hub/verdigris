import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, lstatSync, realpathSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const repo = resolve(import.meta.dirname, '..');
const build = mkdtempSync(join(tmpdir(), 'verdigris-build-'));
const work = realpathSync(mkdtempSync(join(tmpdir(), 'verdigris-test-')));
const root = join(work, 'memory');
const home = join(work, 'home');
mkdirSync(home);
symlinkSync(join(repo, 'node_modules'), join(build, 'node_modules'), 'junction');
writeFileSync(join(build, 'package.json'), '{"type":"module"}');
writeFileSync(join(home, '.gitconfig'), '[user]\n name = Store Tester\n email = store@example.test\n');
const env = { ...process.env, HOME: home, USERPROFILE: home, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1' };
const bin = join(build, 'cli/main.js');
before(() => execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '--outDir', build], { cwd: repo }));
after(() => { for (const path of [work, build]) rmSync(path, { recursive: true, force: true }); });
function run(args: string[], input = '') {
  return execFileSync(process.execPath, [bin, ...args], { cwd: work, env, input, encoding: 'utf8' }).trim();
}

test('init previews, backs up, merges and reapplies without duplicates', () => {
  const file = join(work, 'settings.json');
  const initial = '{"other":true}';
  writeFileSync(file, initial);
  const args = ['init', '--settings', file];
  const shown = run(args);
  assert.match(shown, /Would add to .*settings.json:\n  hooks: \{/);
  assert.doesNotMatch(shown, /other/);
  assert.ok(existsSync(join(root, '.git')));
  const log = execFileSync('git', ['-C', root, 'log', '-1', '--format=%s|%an'], { env, encoding: 'utf8' });
  assert.equal(log.trim(), 'initial store|Store Tester');
  assert.equal(readFileSync(file, 'utf8'), initial);
  assert.equal(existsSync(join(work, '.mcp.json')), false);
  run([...args, '--apply']);
  const backup = readdirSync(work).find(name => name.startsWith('settings.json.bak.'));
  assert.equal(readFileSync(join(work, backup!), 'utf8'), initial);
  const config = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(config.other, true);
  assert.equal(config.hooks.Stop, undefined);
  assert.equal(config.hooks.UserPromptSubmit[0].hooks[0].command, 'verdigris hook prompt');
  assert.match(run([...args, '--apply']), /Already configured/);
  assert.equal(readdirSync(work).filter(name => name.includes('.bak.')).length, 1);
  // --json reports the same plan as data.
  const other = ['init', '--settings', join(work, 'other.json'), '--json'];
  const report = JSON.parse(run(other));
  assert.deepEqual(report.git, { created: false, committed: false });
  assert.equal(report.applied, false);
  const states = Object.fromEntries(report.files.map((f: { path: string; state: string }) => [basename(f.path), f.state]));
  assert.deepEqual(states, { '.mcp.json': 'unchanged', 'other.json': 'preview' });
  const preview = report.files.find((f: { state: string }) => f.state === 'preview');
  assert.equal(preview.create, true);
  assert.deepEqual(preview.changes.map((c: { key: string }) => c.key), ['hooks']);
  assert.equal(preview.changes[0].value.SessionStart[0].hooks[0].command, 'verdigris hook session-start');
  assert.equal(existsSync(join(work, 'other.json')), false);
  const written = JSON.parse(run([...other, '--apply']));
  assert.equal(written.applied, true);
  assert.deepEqual(written.files.map((f: { state: string }) => f.state).sort(), ['unchanged', 'written']);
  assert.ok(existsSync(join(work, 'other.json')));
});

test('commands and hooks share projects, tasks, search and session history', () => {
  run(['add-project', 'sample']);
  const finding = JSON.parse(run(['add-finding','sample','Rotate journal checkpoints','--type','pattern','--json']));
  assert.equal(JSON.parse(run(['findings','sample','--json']))[0].id, finding.id);
  assert.ok(JSON.parse(run(['search','journal','--project','sample','--json'])).some(row => row.id === finding.id));
  const task = JSON.parse(run(['tasks','add','sample','Inspect journal','--json']));
  run(['tasks','done','sample',task.id]);
  assert.equal(JSON.parse(run(['tasks','list','sample','--json']))[0].done, true);
  const session = JSON.parse(run(['session','start','sample','--json'])).session;
  run(['session','end',session.id,'The journal was inspected']);
  const context = (event: string, prompt: string) => JSON.parse(run(['hook',event], JSON.stringify({ cwd: '/work/sample', prompt }))).hookSpecificOutput.additionalContext;
  const sessions = readdirSync(join(root, '.sessions'));
  assert.equal(run(['hook','session-start'], JSON.stringify({ cwd: '/work/unknown' })), '');
  assert.equal(run(['hook','session-start'], '{}'), '');
  assert.match(context('session-start',''), /journal was inspected/);
  assert.deepEqual(readdirSync(join(root, '.sessions')), sessions);
  assert.match(context('prompt','nonexistent journal'), /journal/i);
  assert.equal(run(['hook','prompt'], '{'), '');
  assert.equal(run(['hook','prompt'], '{"prompt":"xyznonexistent"}'), '');
  assert.equal(run(['hook','stop']), '');
  const replacement = JSON.parse(run(['add-finding','sample','Checkpoint rotation failed','--json']));
  run(['contradict','sample',finding.id,replacement.id,'Rotation failed in staging']);
  assert.equal(JSON.parse(run(['findings','sample','--json'])).find(row => row.id === finding.id).status, 'contradicted');
  assert.notEqual(spawnSync(process.execPath, [bin,'tasks','done'], { env }).status, 0);
});

test('sync reports local changes, then establishes and uses a remote', () => {
  writeFileSync(join(root, 'note.md'), 'sync test');
  assert.match(run(['sync']), /Committed store changes.*No remote/s);
  assert.match(run(['sync']), /already clean/i);
  const remote = join(work, 'remote.git');
  execFileSync('git', ['init', '--bare', '--quiet', remote], { env });
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', remote], { env });
  assert.match(run(['sync']), /Skipped pull.*Pushed/s);
  assert.match(run(['sync']), /Pulled.*Pushed/s);
  const local = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { env, encoding: 'utf8' }).trim();
  assert.match(execFileSync('git', ['-C', remote, 'show-ref'], { env, encoding: 'utf8' }), new RegExp(local));
});

test('MCP stdio advertises the tools and reads a project summary', async () => {
  run(['add-project', 'handbook', 'Daily notes']);
  const client = new Client({ name: 'integration-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], env: { HOME: home, USERPROFILE: home, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1' } });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'verdigris');
    const { tools } = await client.listTools();
    for (const name of ['search_knowledge','add_finding','get_findings','get_project_summary','add_task','complete_task','get_tasks','session_start','session_end','supersede_finding','retract_finding','contradict_finding']) {
      assert.ok(tools.some(t => t.name === name), name);
    }
    const response = await client.callTool({ name: 'get_project_summary', arguments: { project: 'handbook' } });
    assert.match(JSON.stringify(response.content), /Daily notes/);
    rmSync(join(root, 'handbook', 'summary.md'));
    const summary = await client.callTool({ name: 'get_project_summary', arguments: { project: 'handbook' } });
    assert.deepEqual(summary.content, [{ type: 'text', text: '""' }]);
    mkdirSync(join(root, 'handbook', 'summary.md'));
    const failure = await client.callTool({ name: 'get_project_summary', arguments: { project: 'handbook' } });
    assert.equal(failure.isError, true);
    assert.ok(!JSON.stringify(failure.content).includes(root));
    for (const tool of tools) {
      for (const field of Object.values(tool.inputSchema.properties ?? {}) as { type?: string; enum?: unknown; maxLength?: number }[]) {
        if (field.type === 'string' && !field.enum) assert.ok(field.maxLength === 8000 || (tool.name === 'import_project' && field.maxLength! > 8000), tool.name);
      }
    }
    const oversized = await client.callTool({ name: 'add_task', arguments: { project: 'handbook', text: 'x'.repeat(8001) } });
    assert.equal(oversized.isError, true);
    // Every list an agent can send has a length limit, and so does every string inside one.
    type Field = { type?: string; enum?: unknown; maxLength?: number; maxItems?: number; items?: Field; properties?: Record<string, Field> };
    const lists: string[] = [];
    const walk = (field: Field, where: string) => {
      if (field.type === 'array') { assert.ok(field.maxItems! > 0 && field.maxItems! <= 20, where); lists.push(where); walk(field.items!, where + '[]'); }
      if (field.type === 'object') for (const [k, f] of Object.entries(field.properties ?? {})) walk(f, `${where}.${k}`);
      if (field.type === 'string' && !field.enum && !where.startsWith('import_project.data')) assert.ok(field.maxLength! <= 8000, where);
    };
    for (const tool of tools) walk(tool.inputSchema as Field, tool.name);
    assert.deepEqual(lists.sort(), ['add_finding.paths', 'edit_finding.paths', 'session_end.suggestions', 'suggest_findings.suggestions']);
    const message = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      assert.equal(r.isError, true, name);
      return (r.content as { text: string }[])[0]!.text;
    };
    assert.match(await message('add_finding', { project: 'handbook' }), /expected string, received undefined at text/);
    assert.match(await message('add_finding', { project: 'handbook', text: 'Notes', type: 'gossip' }), /Invalid finding type at type/);
    assert.match(await message('get_findings', { project: 'handbook', status: 'maybe' }), /Invalid status at status/);
    assert.match(await message('add_finding', { project: 'handbook', text: 'Notes', paths: Array(21).fill('a.md') }), /<=20 items at paths/);
    assert.match(await message('suggest_findings', { project: 'handbook', suggestions: Array(21).fill({ text: 'Notes' }) }), /<=20 items at suggestions/);
    assert.match(await message('add_finding', { project: 'handbook', text: 'Notes', commit: 'zz' }), /must match pattern .* at commit/);
  } finally { await client.close(); }
});

test('init follows config links, names conflicting keys, and protects home', () => {
  const cwd = mkdtempSync(join(work, 'linked-'));
  for (const file of ['server', 'settings']) {
    writeFileSync(join(cwd, file), '{}');
    symlinkSync(file, join(cwd, file + '.json'));
  }
  const args = ['init', '--apply', '--mcp-config', join(cwd, 'server.json'), '--settings', join(cwd, 'settings.json')];
  run(args);
  for (const [file, key] of [['server', 'mcpServers'], ['settings', 'hooks']]) {
    assert.ok(lstatSync(join(cwd, file + '.json')).isSymbolicLink());
    assert.ok(JSON.parse(readFileSync(join(cwd, file), 'utf8'))[key]);
  }
  writeFileSync(join(cwd, 'settings'), '{"hooks":{"SessionStart":42}}');
  const conflict = spawnSync(process.execPath, [bin, ...args], { env, cwd, encoding: 'utf8' });
  assert.equal(conflict.status, 4);
  assert.match(conflict.stderr, /settings.json.*hooks.SessionStart/);
  assert.ok(!conflict.stderr.includes(cwd));
  const refused = spawnSync(process.execPath, [bin, 'init', '--apply'], { env, cwd: home, encoding: 'utf8' });
  assert.match(refused.stderr, /--mcp-config/);
  assert.equal(refused.status, 4);
  assert.equal(existsSync(join(home, '.mcp.json')), false);
  run(['init', '--apply', '--mcp-config', join(home, '.mcp.json')]);
  assert.ok(existsSync(join(home, '.mcp.json')));
});

test('init restores original configs when a later rename fails', () => {
  const cwd = mkdtempSync(join(work, 'rollback-'));
  const preload = join(cwd, 'fault.cjs');
  writeFileSync(preload, `const fs = require('node:fs');
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (to === process.env.FAIL_TARGET && from.includes('.tmp.')) {
    if (!fs.readdirSync(process.cwd()).some(f => f.startsWith('settings.json.bak.'))) process.exit(91);
    throw Error('rename fault');
  }
  return rename(from, to);
};
require('node:module').syncBuiltinESMExports();`);
  const settings = join(cwd, 'settings.json');
  for (const existing of [true, false]) {
    const mcp = join(cwd, '.mcp.json');
    if (existing) writeFileSync(mcp, '{ "custom": true }');
    else rmSync(mcp);
    writeFileSync(settings, '{}');
    const result = spawnSync(process.execPath, ['--require', preload, bin, 'init', '--apply', '--settings', settings], {
      cwd, env: { ...env, FAIL_TARGET: settings }, encoding: 'utf8'
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /settings.json.*hooks/);
    if (existing) assert.equal(readFileSync(mcp, 'utf8'), '{ "custom": true }');
    else assert.equal(existsSync(mcp), false);
    assert.equal(readFileSync(settings, 'utf8'), '{}');
    assert.ok(!readdirSync(cwd).some(f => /\.(tmp|bak)\./.test(f)));
  }
});

test('init leaves configs intact when preparation fails', () => {
  const cwd = mkdtempSync(join(work, 'prepare-'));
  const blocked = join(cwd, 'blocker');
  writeFileSync(blocked, 'regular file');
  const mcp = join(cwd, '.mcp.json');
  writeFileSync(mcp, '{}');
  const result = spawnSync(process.execPath, [bin, 'init', '--apply', '--settings', join(blocked, 'settings.json')], { cwd, env, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /settings\.json \(hooks\): a folder on its path is a file/);
  assert.equal(readFileSync(mcp, 'utf8'), '{}');
  assert.deepEqual(readdirSync(cwd).sort(), ['.mcp.json', 'blocker']);
});

test('doctor reports independent checks and CLI classifies failures', () => {
  function execute(args: string[], store = root) {
    return spawnSync(process.execPath, [bin, ...args], { cwd: work, env: { ...env, VERDIGRIS_HOME: store }, encoding: 'utf8' });
  }
  assert.equal(execute(['unknown']).status, 2);
  assert.equal(execute(['--bogus']).status, 2);
  assert.equal(execute(['tasks','done','sample','missing']).status, 3);
  const invalid = execute(['add-project', join(work, 'unsafe')]);
  assert.equal(invalid.status, 4);
  assert.ok(!invalid.stderr.includes(work));
  const fresh = join(work, 'doctor-store');
  for (const [exists, readable] of [[false, false], [true, true]]) {
    if (exists) mkdirSync(fresh);
    const failed = execute(['doctor','--json'], fresh);
    assert.equal(failed.status, 1);
    assert.deepEqual(JSON.parse(failed.stdout), { exists, readable, index: false, ids: readable });
    assert.equal(existsSync(join(fresh, '.index.db')), false);
  }
  writeFileSync(join(fresh, '.index.db'), 'corrupt');
  assert.equal(execute(['doctor'], fresh).status, 1);
  const healthy = execute(['doctor','--json']);
  assert.equal(healthy.status, 0);
  assert.deepEqual(JSON.parse(healthy.stdout), { exists: true, readable: true, index: true, ids: true });
});
