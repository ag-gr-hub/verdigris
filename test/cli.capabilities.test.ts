import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const repo = resolve(import.meta.dirname, '..');
const build = mkdtempSync(join(tmpdir(), 'verdigris-build-'));
const work = realpathSync(mkdtempSync(join(tmpdir(), 'verdigris-cap-')));
const root = join(work, 'memory');
const home = join(work, 'home');
mkdirSync(home);
symlinkSync(join(repo, 'node_modules'), join(build, 'node_modules'), 'junction');
writeFileSync(join(build, 'package.json'), '{"type":"module","version":"9.8.7"}');
const env = { ...process.env, HOME: home, USERPROFILE: home, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1', NO_COLOR: '1' };
const bin = join(build, 'dist/cli/main.js');
before(() => execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '--outDir', join(build, 'dist')], { cwd: repo }));
after(() => { for (const path of [work, build]) rmSync(path, { recursive: true, force: true }); });

function exec(args: string[], input = '') {
  return spawnSync(process.execPath, [bin, ...args], { cwd: work, env, input, encoding: 'utf8' });
}
function run(args: string[], input = '') {
  const r = exec(args, input);
  assert.equal(r.status, 0, `vg ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}
const json = (args: string[], input = '') => JSON.parse(run([...args, '--json'], input));

test('projects: list, show, summary, rename, archive, delete with confirmation, trash restore', () => {
  run(['project', 'add', 'alpha', 'First summary']);
  run(['add-project', 'beta']);
  assert.equal(run(['projects']), 'alpha\nbeta');
  assert.deepEqual(json(['projects']), ['alpha', 'beta']);
  run(['project', 'summary', 'alpha', '-'], 'Read from stdin\n');
  assert.equal(run(['project', 'summary', 'alpha']), 'Read from stdin');
  assert.equal(json(['project', 'show', 'alpha']).summary, 'Read from stdin\n');
  assert.deepEqual(json(['project', 'rename', 'beta', 'gamma']), { ok: true, project: 'gamma' });
  assert.equal(exec(['project', 'rename', 'gamma', 'alpha']).status, 5, 'name taken is a conflict');
  run(['project', 'archive', 'gamma']);
  assert.equal(run(['projects', '--archived']), 'gamma');
  run(['project', 'unarchive', 'gamma']);
  const refused = exec(['project', 'delete', 'gamma']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--yes/);
  const { trash } = json(['project', 'delete', 'gamma', '--yes']);
  assert.equal(run(['projects']), 'alpha');
  assert.equal(json(['trash'])[0].id, trash.id);
  run(['trash', 'restore', trash.id]);
  assert.equal(run(['projects']), 'alpha\ngamma');
  const missing = exec(['project', 'show', 'nope']);
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /Project not found: nope/);
});

test('findings: edit, pin, remove, reinstate, history, review queue', () => {
  const a = json(['add-finding', 'alpha', 'Pool size is 10', '--type', 'decision']);
  const b = json(['add-finding', 'alpha', 'Pool size is 20', '--confidence', '0.2']);
  assert.equal(b.review, true);
  assert.equal(json(['finding', 'edit', 'alpha', a.id, '--type', 'none']).type, undefined);
  assert.equal(json(['finding', 'edit', 'alpha', a.id, '--text', 'Pool size is 12']).text, 'Pool size is 12');
  assert.equal(exec(['finding', 'edit', 'alpha', a.id]).status, 2);
  assert.equal(exec(['finding', 'edit', 'alpha', a.id, '--type', 'bogus']).status, 4);
  assert.equal(json(['finding', 'pin', 'alpha', a.id]).pinned, true);
  assert.deepEqual(json(['findings', 'alpha', '--pinned']).map((f: { id: string }) => f.id), [a.id]);
  assert.deepEqual(json(['review']).map((i: { finding: { id: string } }) => i.finding.id), [b.id]);
  json(['review', 'approve', 'alpha', b.id]);
  assert.deepEqual(json(['review']), []);
  run(['supersede', 'alpha', a.id, b.id]);
  const shown = json(['finding', 'show', 'alpha', b.id]);
  assert.deepEqual(shown.history.map((f: { id: string }) => f.id), [a.id, b.id]);
  assert.equal(json(['findings', 'alpha']).length, 1, 'superseded findings are hidden by default');
  assert.equal(json(['findings', 'alpha', '--history']).length, 2);
  assert.equal(json(['finding', 'reinstate', 'alpha', a.id]).status, 'active');
  const removed = json(['finding', 'remove', 'alpha', a.id]);
  assert.equal(json(['findings', 'alpha']).length, 1);
  run(['trash', 'restore', removed.trash.id]);
  assert.equal(json(['findings', 'alpha']).length, 2);
  const unknown = exec(['finding', 'pin', 'alpha', 'f00000000']);
  assert.equal(unknown.status, 3);
  assert.match(unknown.stderr, /Finding f00000000 not found in alpha/);
});

test('tasks: edit, reopen, move counting from 1, remove', () => {
  const t1 = json(['tasks', 'add', 'alpha', 'One']);
  const t2 = json(['tasks', 'add', 'alpha', 'Two']);
  run(['tasks', 'edit', 'alpha', t1.id, 'One again']);
  run(['tasks', 'done', 'alpha', t1.id]);
  assert.equal(json(['tasks', 'reopen', 'alpha', t1.id]).done, false);
  assert.deepEqual(json(['tasks', 'move', 'alpha', t2.id, '1']).map((t: { id: string }) => t.id), [t2.id, t1.id]);
  assert.equal(exec(['tasks', 'move', 'alpha', t2.id, '0']).status, 4);
  assert.match(run(['tasks', 'list', 'alpha']), /^1\. \[ \] Two .*\n {2}2\. \[ \] One again/);
  json(['tasks', 'remove', 'alpha', t2.id]);
  assert.equal(json(['tasks', 'list', 'alpha']).length, 1);
});

test('export, import, stats, status, config, prune, sessions', () => {
  const file = join(work, 'alpha.json');
  run(['project', 'export', 'alpha', '--out', file]);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(exported.format, 'verdigris-project');
  assert.equal(exec(['project', 'import', file]).status, 5);
  const r = json(['project', 'import', file, '--as', 'copy']);
  assert.equal(r.project, 'copy');
  assert.equal(json(['project', 'import', '-', '--as', 'copy', '--merge'], readFileSync(file, 'utf8')).findings, 0);
  assert.equal(exec(['project', 'import', join(work, 'missing.json')]).status, 3);
  const bad = exec(['project', 'import', '-'], '{ not json');
  assert.equal(bad.status, 4);

  const stats = json(['stats']);
  assert.equal(stats.projects, 3);
  const status = json(['status']);
  assert.equal(status.store, root);
  assert.equal(status.git.repo, false);
  assert.match(run(['status']), /3 projects/);

  assert.equal(json(['config', 'set', 'hook.maxResults', '2']).value, 2);
  assert.equal(run(['config', 'get', 'hook.maxResults']), '2');
  assert.equal(json(['config', 'set', 'keywords.stop', 'alpha', 'beta']).value.length, 2);
  assert.match(run(['config']), /retentionDays = 30/);
  const invalid = exec(['config', 'set', 'retentionDays', 'soon']);
  assert.equal(invalid.status, 4);
  assert.match(invalid.stderr, /retentionDays must be a whole number from 1 to 3650/);
  assert.equal(json(['config', 'unset', 'hook.maxResults']).value, 4);
  assert.deepEqual(json(['prune']), { trash: 0, sessions: 0 });

  const s = json(['session', 'start', 'alpha']).session;
  run(['session', 'end', s.id, 'Wrapped up']);
  assert.equal(json(['session', 'list', '--project', 'alpha'])[0].summary, 'Wrapped up');

  const hook = (event: string, prompt = '') => {
    const out = run(['hook', event], JSON.stringify({ cwd: '/work/alpha', prompt }));
    return out ? JSON.parse(out).hookSpecificOutput.additionalContext as string : '';
  };
  const start = hook('session-start');
  assert.match(start, /Pinned truths:\n- Pool size is 12/);
  assert.match(start, /Wrapped up/);
  assert.match(hook('prompt', 'what pool size again'), /Pool size/);
  run(['config', 'set', 'keywords.stop', 'pool', 'size', 'again']);
  assert.equal(hook('prompt', 'what pool size again'), '', 'configured stop words are never searched');
  run(['config', 'unset', 'keywords.stop']);
});

test('help, completions, version, usage errors and messages without paths', () => {
  assert.match(run(['--help']), /Exit codes: 0 ok/);
  assert.match(run(['help', 'project']), /vg project rename OLD NEW/);
  assert.match(run(['tasks', '--help']), /vg tasks move PROJECT ID POSITION/);
  assert.equal(run(['--version']), '9.8.7');
  assert.deepEqual(json(['--version']), { version: '9.8.7' });
  const missing = exec(['finding', 'show', 'nowhere', 'f00000000', '--json']);
  assert.equal(missing.status, 3);
  assert.equal(missing.stdout, '');
  assert.deepEqual(JSON.parse(missing.stderr).error, { code: 'not_found', exit: 3, message: 'Project not found: nowhere.' });
  assert.equal(JSON.parse(exec(['frobnicate', '--json']).stderr).error.code, 'usage');
  for (const shell of ['bash', 'zsh', 'fish']) assert.match(run(['completion', shell]), /vg projects/);
  assert.equal(exec(['completion', 'tcsh']).status, 2);
  const wrong = exec(['tasks', 'add', 'alpha']);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /Usage: vg tasks add PROJECT TEXT/);
  assert.match(exec(['--nope']).stderr, /Unknown option '--nope'/);
  assert.match(exec(['project', 'frobnicate']).stderr, /Unknown subcommand "frobnicate"/);
  const outside = exec(['add-finding', join(work, 'x', 'y'), 'text']);
  assert.equal(outside.status, 4);
  assert.ok(!outside.stderr.includes(work));
  assert.ok(!run(['status']).includes('\x1b['), 'NO_COLOR and pipes stay plain');
});

test('MCP exposes the full surface', async () => {
  const client = new Client({ name: 'capabilities-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], env: { HOME: home, USERPROFILE: home, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1' } });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    return { error: r.isError === true, value: r.isError ? r.content[0]!.text : JSON.parse(r.content[0]!.text) };
  };
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(t => t.name);
    for (const name of ['list_projects', 'add_project', 'set_project_summary', 'rename_project', 'archive_project', 'unarchive_project',
      'delete_project', 'export_project', 'import_project', 'get_finding', 'edit_finding', 'pin_finding', 'reinstate_finding',
      'remove_finding', 'review_queue', 'review_finding', 'edit_task', 'move_task', 'remove_task', 'list_sessions', 'store_stats',
      'get_config', 'list_trash', 'restore_trash']) assert.ok(names.includes(name), name);

    await call('add_project', { project: 'mcp', summary: 'Via tools' });
    await call('set_project_summary', { project: 'mcp', summary: 'Changed' });
    assert.equal((await call('get_project_summary', { project: 'mcp' })).value, 'Changed\n');
    const f = (await call('add_finding', { project: 'mcp', text: 'Guess', confidence: 0.1 })).value;
    assert.equal((await call('review_queue', { project: 'mcp' })).value.length, 1);
    assert.equal((await call('review_finding', { project: 'mcp', id: f.id, decision: 'reject' })).value.status, 'retracted');
    assert.equal((await call('reinstate_finding', { project: 'mcp', id: f.id })).value.status, 'active');
    assert.equal((await call('edit_finding', { project: 'mcp', id: f.id, type: 'pattern' })).value.type, 'pattern');
    assert.equal((await call('edit_finding', { project: 'mcp', id: f.id })).error, true);
    assert.equal((await call('pin_finding', { project: 'mcp', id: f.id })).value.pinned, true);
    const t = (await call('add_task', { project: 'mcp', text: 'Do it' })).value;
    assert.equal((await call('edit_task', { project: 'mcp', id: t.id, done: true })).value.done, true);
    const refused = await call('delete_project', { project: 'mcp', confirm: 'nope' });
    assert.equal(refused.error, true);
    assert.match(refused.value, /confirm must repeat/);
    const exported = (await call('export_project', { project: 'mcp' })).value;
    const imported = await call('import_project', { data: JSON.stringify(exported), as: 'mcp-copy' });
    assert.equal(imported.value.findings, 1);
    const trashed = (await call('delete_project', { project: 'mcp-copy', confirm: 'mcp-copy' })).value;
    assert.equal((await call('list_trash')).value.some((e: { id: string }) => e.id === trashed.id), true);
    await call('restore_trash', { id: trashed.id });
    assert.ok((await call('list_projects')).value.includes('mcp-copy'));
    assert.equal(typeof (await call('store_stats')).value.findings.total, 'number');
    assert.equal((await call('get_config')).value.retentionDays, 30);
    const missing = await call('get_finding', { project: 'mcp', id: 'f00000000' });
    assert.equal(missing.error, true);
    assert.match(missing.value, /not found/);
  } finally { await client.close(); }
});

test('install claude previews, then merges MCP and hooks into project or user files', () => {
  const project = join(work, 'install-project');
  mkdirSync(project);
  const gitConfig = join(work, 'gitconfig');
  writeFileSync(gitConfig, '[user]\n\tname = Install Test\n\temail = install@example.invalid\n');
  const vg = (args: string[], cwd = project) => spawnSync(process.execPath, [bin, ...args], { cwd, env: { ...env, GIT_CONFIG_GLOBAL: gitConfig }, encoding: 'utf8' });
  const preview = JSON.parse(vg(['install', 'claude', '--json']).stdout);
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.files.map((f: { path: string; state: string }) => [f.path.slice(project.length + 1), f.state]),
    [['.mcp.json', 'preview'], [join('.claude', 'settings.json'), 'preview']]);
  assert.deepEqual(readdirSync(project), [], 'preview writes nothing');

  assert.equal(vg(['install', 'claude', '--apply']).status, 0);
  const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8'));
  assert.equal(settings.hooks.UserPromptSubmit[0].hooks[0].command, 'verdigris hook prompt');
  assert.equal(settings.hooks.SessionStart[0].hooks[0].command, 'verdigris hook session-start');
  assert.deepEqual(JSON.parse(readFileSync(join(project, '.mcp.json'), 'utf8')).mcpServers.verdigris, { command: 'verdigris', args: ['mcp'] });
  assert.ok(JSON.parse(vg(['install', 'claude', '--json']).stdout).files.every((f: { state: string }) => f.state === 'unchanged'));

  // User scope keeps everything already in the home files and backs them up.
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude.json'), '{"keep":1,"mcpServers":{"other":{"command":"x"}}}');
  writeFileSync(join(home, '.claude', 'settings.json'), '{"theme":"dark","hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"other"}]}]}}');
  const user = JSON.parse(vg(['install', 'claude', '--scope', 'user', '--apply', '--json']).stdout);
  assert.equal(user.scope, 'user');
  assert.ok(user.files.every((f: { backup?: string }) => f.backup));
  const config = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
  assert.equal(config.keep, 1);
  assert.deepEqual(Object.keys(config.mcpServers), ['other', 'verdigris']);
  const hooks = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
  assert.equal(hooks.theme, 'dark');
  assert.deepEqual(hooks.hooks.UserPromptSubmit.map((g: { hooks: { command: string }[] }) => g.hooks[0]!.command), ['other', 'verdigris hook prompt']);

  const unknown = vg(['install', 'editor']);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown client "editor"\. Known clients: claude, codex, /);
  assert.equal(vg(['install', 'claude', '--scope', 'team']).status, 2);
  const inHome = vg(['install', 'claude'], home);
  assert.equal(inHome.status, 2);
  assert.match(inHome.stderr, /--scope user/);
});

test('maintain previews retention, applies it with --apply, and sync --dry-run reports without changing', () => {
  run(['project', 'add', 'retire']);
  const a = json(['add-finding', 'retire', 'First guess']);
  const b = json(['add-finding', 'retire', 'Better guess']);
  run(['supersede', 'retire', a.id, b.id]);
  assert.equal(run(['maintain']), 'Nothing to tidy.');
  const file = join(root, 'retire', 'FINDINGS.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/changed:\d{4}-\d{2}-\d{2}/, 'changed:2020-01-01'));
  run(['config', 'set', 'retention.expireAfterDays', '30']);
  const preview = run(['maintain']);
  assert.match(preview, new RegExp(`Would move ${a.id} in retire to the trash: superseded since 2020-01-01\\.`));
  assert.match(preview, /Run again with --apply/);
  const dry = json(['sync', '--dry-run']);
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.maintenance.expire.map((e: { id: string }) => e.id), [a.id]);
  assert.ok(json(['findings', 'retire', '--history']).some((f: { id: string }) => f.id === a.id), 'dry runs change nothing');
  const applied = json(['maintain', '--apply']);
  assert.equal(applied.applied, true);
  assert.ok(!json(['findings', 'retire', '--history']).some((f: { id: string }) => f.id === a.id));
  assert.ok(json(['trash']).some((t: { label: string }) => t.label === 'First guess'));
  run(['config', 'unset', 'retention.expireAfterDays']);
});

test('import-md previews notes from files and folders, applies them once, and keeps paths out of output', () => {
  const notes = join(work, 'notes');
  mkdirSync(join(notes, 'deep'), { recursive: true });
  writeFileSync(join(notes, 'billing.md'), '# Billing\n\n## Pitfalls\n\n- Webhooks retry for three days\n- [ ] Write the runbook\n');
  writeFileSync(join(notes, 'deep', 'FINDINGS.md'), '## 2026-02-10\n\n- [decision] Use integer cents <!-- fid:1a2b3c4d -->\n- [bug] Old <!-- fid:2b3c4d5e status:retracted -->\n');
  writeFileSync(join(notes, 'skip.txt'), '- not markdown');
  const preview = run(['import-md', 'imported', notes]);
  assert.match(preview, /notes\/billing\.md: 1 finding, 1 task/);
  assert.match(preview, /notes\/deep\/FINDINGS\.md \(findings file\): 1 finding, 0 tasks; 1 withdrawn left out/);
  assert.match(preview, /Would import 2 findings and 1 task into imported, a new project\. Run again with --apply/);
  assert.ok(!preview.includes(work), 'no absolute paths');
  assert.ok(!json(['projects']).includes('imported'), 'a preview writes nothing');
  const applied = json(['import-md', 'imported', notes, '--apply', '--type', 'context']);
  assert.equal(applied.applied, true);
  const findings = json(['findings', 'imported']);
  assert.deepEqual(findings.map((f: { text: string; type: string; created: string }) => [f.text, f.type]).sort(),
    [['Use integer cents', 'decision'], ['Webhooks retry for three days', 'pitfall']]);
  assert.ok(findings.every((f: { source: string }) => /^import:notes\//.test(f.source)));
  assert.equal(json(['findings', 'imported']).find((f: { text: string }) => f.text === 'Use integer cents').created, '2026-02-10');
  assert.equal(json(['tasks', 'list', 'imported']).length, 1);
  const again = json(['import-md', 'imported', join(notes, 'billing.md'), '--apply']);
  assert.equal(again.duplicates, 2);
  assert.equal(json(['findings', 'imported']).length, 2, 'importing twice adds nothing');
  const missing = exec(['import-md', 'imported', join(work, 'nope.md')]);
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /Path 1 cannot be read/);
  assert.ok(!missing.stderr.includes(work));
  assert.equal(exec(['import-md', 'imported']).status, 2);
  assert.equal(exec(['import-md', 'bad name', notes]).status, 4);
  // Search tolerates the typo; --exact does not.
  assert.equal(json(['search', 'webhoks', '--project', 'imported'])[0].snippet, 'Webhooks retry for three days');
  assert.deepEqual(json(['search', 'webhoks', '--project', 'imported', '--exact']), []);
});

test('Markdown import keeps task and finding deduplication separate', () => {
  const notes = join(work, 'namespaces.md');
  writeFileSync(notes, '- task:rotate keys\n- [ ] rotate keys\n');
  const r = json(['import-md', 'namespaces', notes, '--apply']);
  assert.equal(r.tasks.length, 1);
  assert.equal(r.findings.length, 1);
  assert.equal(json(['import-md', 'namespaces', notes]).duplicates, 2);
});
