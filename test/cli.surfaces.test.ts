import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const repo = resolve(import.meta.dirname, '..');
const build = mkdtempSync(join(repo, '.surface-test-'));
const work = mkdtempSync(join(tmpdir(), 'verdigris-test-'));
const root = join(work, 'memory');
writeFileSync(join(work, '.gitconfig'), '[user]\n name = Store Tester\n email = store@example.test\n');
const env = { ...process.env, HOME: work, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1' };
const bin = join(build, 'cli/main.js');
before(() => execFileSync(join(repo, 'node_modules/.bin/tsc'), ['--outDir', build], { cwd: repo }));
after(() => { for (const path of [work, build]) rmSync(path, { recursive: true, force: true }); });
function run(args: string[], input = '') {
  return execFileSync(process.execPath, [bin, ...args], { cwd: work, env, input, encoding: 'utf8' }).trim();
}

test('init previews, backs up, merges and reapplies without duplicates', () => {
  const file = join(work, 'settings.json');
  const initial = '{"other":true}';
  writeFileSync(file, initial);
  const args = ['init', '--settings', file];
  assert.match(run(args), /Would write/);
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
  assert.equal(config.hooks.UserPromptSubmit[0].hooks[0].command, 'verdigris hook prompt');
  assert.match(run([...args, '--apply']), /Already configured/);
  assert.equal(readdirSync(work).filter(name => name.includes('.bak.')).length, 1);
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
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], env: { HOME: work, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1' } });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'verdigris');
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ['search_knowledge','add_finding','get_findings','get_project_summary','add_task','complete_task','get_tasks','session_start','session_end','supersede_finding','retract_finding','contradict_finding'].sort());
    const response = await client.callTool({ name: 'get_project_summary', arguments: { project: 'handbook' } });
    assert.match(JSON.stringify(response.content), /Daily notes/);
  } finally { await client.close(); }
});
