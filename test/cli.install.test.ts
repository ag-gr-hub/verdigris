import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { planChanges } from '../src/cli/init.ts';
import { planInstall } from '../src/cli/clients.ts';

// Every client is installed into temporary project and home folders seeded with the
// fixture configuration in test/fixtures/agents. Nothing here reads or writes the
// real home directory.
const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const fixtures = resolve(import.meta.dirname, 'fixtures/agents');
const work = realpathSync(mkdtempSync(join(tmpdir(), 'vg-install-')));
after(() => rmSync(work, { recursive: true, force: true }));
writeFileSync(join(work, 'gitconfig'), '[user]\n name = Install Tester\n email = install@example.test\n');
const env: Record<string, string | undefined> = { ...process.env, GIT_CONFIG_GLOBAL: join(work, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', NODE_NO_WARNINGS: '1', NO_COLOR: '1', VERDIGRIS_HOME: join(work, 'store') };
for (const name of ['CODEX_HOME', 'COPILOT_HOME', 'CLINE_MCP_SETTINGS_PATH', 'XDG_CONFIG_HOME']) delete env[name];

let n = 0;
function fresh() {
  const dir = join(work, `case-${++n}`);
  const home = join(dir, 'home');
  const project = join(dir, 'project');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  return { home, project };
}
function vg(args: string[], cwd: string, home: string, extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--experimental-strip-types', main, ...args], { cwd, env: { ...env, HOME: home, USERPROFILE: home, ...extra }, encoding: 'utf8' });
}
function seed(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(fixtures, from), to);
}
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll('\\', '/')).sort();
const commands = (groups: { hooks: { command: string }[] }[]) => groups.flatMap((g) => g.hooks.map((h) => h.command));

interface Case {
  client: string;
  scope: 'project' | 'user';
  seed: [string, string][];               // fixture -> path under the scope's folder
  check: (at: (p: string) => string) => void;
}

const cases: Case[] = [
  {
    client: 'claude', scope: 'project',
    seed: [['claude/mcp.json', '.mcp.json'], ['claude/settings.json', '.claude/settings.json']],
    check: (at) => {
      const mcp = readJson(at('.mcp.json'));
      assert.deepEqual(Object.keys(mcp.mcpServers), ['docs', 'verdigris']);
      assert.deepEqual(mcp.mcpServers.verdigris, { command: 'verdigris', args: ['mcp'] });
      const s = readJson(at('.claude/settings.json'));
      assert.deepEqual(s.permissions, { allow: ['Bash(npm test)'] });
      assert.deepEqual(commands(s.hooks.UserPromptSubmit), ['lint-prompt', 'verdigris hook prompt']);
      assert.deepEqual(commands(s.hooks.SessionStart), ['verdigris hook session-start']);
    },
  },
  {
    client: 'codex', scope: 'project',
    seed: [['codex/config.toml', '.codex/config.toml'], ['codex/hooks.json', '.codex/hooks.json']],
    check: (at) => {
      const toml = readFileSync(at('.codex/config.toml'), 'utf8');
      assert.ok(toml.startsWith(readFileSync(join(fixtures, 'codex/config.toml'), 'utf8')), 'existing settings are kept in place');
      assert.ok(toml.endsWith('\n\n[mcp_servers.verdigris]\ncommand = "verdigris"\nargs = ["mcp"]\nenv_vars = ["VERDIGRIS_HOME"]\n'));
      const hooks = readJson(at('.codex/hooks.json'));
      assert.equal(hooks.description, 'Workspace hooks.');
      assert.deepEqual(commands(hooks.hooks.SessionStart), ['load-notes', 'verdigris hook session-start']);
      assert.equal(hooks.hooks.SessionStart[0].matcher, 'startup|resume');
      assert.deepEqual(commands(hooks.hooks.UserPromptSubmit), ['verdigris hook prompt']);
    },
  },
  {
    client: 'codex', scope: 'user',
    seed: [['codex/config.toml', '.codex/config.toml']],
    check: (at) => {
      assert.match(readFileSync(at('.codex/config.toml'), 'utf8'), /model = "example-model"[\s\S]*\[mcp_servers\.verdigris\]/);
      assert.deepEqual(commands(readJson(at('.codex/hooks.json')).hooks.UserPromptSubmit), ['verdigris hook prompt']);
    },
  },
  {
    client: 'gemini', scope: 'user',
    seed: [['gemini/settings.json', '.gemini/settings.json']],
    check: (at) => {
      const s = readJson(at('.gemini/settings.json'));
      assert.equal(s.theme, 'Default');
      assert.deepEqual(Object.keys(s.mcpServers), ['docs', 'verdigris']);
      assert.deepEqual(commands(s.hooks.BeforeTool), ['check-write']);
      assert.deepEqual(commands(s.hooks.BeforeAgent), ['verdigris hook prompt']);
      assert.deepEqual(commands(s.hooks.SessionStart), ['verdigris hook session-start']);
      assert.equal(s.hooks.UserPromptSubmit, undefined, 'Gemini names the prompt event BeforeAgent');
    },
  },
  {
    client: 'gemini', scope: 'project', seed: [],
    check: (at) => assert.deepEqual(readJson(at('.gemini/settings.json')).mcpServers.verdigris, { command: 'verdigris', args: ['mcp'] }),
  },
  {
    client: 'copilot', scope: 'user',
    seed: [['copilot/mcp-config.json', '.copilot/mcp-config.json']],
    check: (at) => {
      const s = readJson(at('.copilot/mcp-config.json'));
      assert.deepEqual(Object.keys(s.mcpServers), ['playwright', 'verdigris']);
      assert.deepEqual(s.mcpServers.verdigris, { type: 'stdio', command: 'verdigris', args: ['mcp'], tools: ['*'] });
    },
  },
  {
    client: 'copilot', scope: 'project', seed: [],
    check: (at) => assert.equal(readJson(at('.mcp.json')).mcpServers.verdigris.type, 'stdio'),
  },
  {
    client: 'cline', scope: 'user',
    seed: [['cline/cline_mcp_settings.json', '.cline/data/settings/cline_mcp_settings.json']],
    check: (at) => {
      const s = readJson(at('.cline/data/settings/cline_mcp_settings.json'));
      assert.deepEqual(Object.keys(s.mcpServers), ['local-server', 'verdigris']);
      assert.deepEqual(s.mcpServers.verdigris, { command: 'verdigris', args: ['mcp'], disabled: false });
    },
  },
  {
    client: 'continue', scope: 'project', seed: [],
    check: (at) => {
      const yaml = readFileSync(at('.continue/mcpServers/verdigris.yaml'), 'utf8');
      assert.match(yaml, /^name: Verdigris\nversion: 0\.0\.1\nschema: v1\nmcpServers:\n  - name: verdigris\n    command: verdigris\n    args:\n      - mcp\n$/);
    },
  },
  {
    client: 'devin', scope: 'project',
    seed: [['devin/mcp_config.json', '.devin/mcp_config.json'], ['devin/hooks.v1.json', '.devin/hooks.v1.json']],
    check: (at) => {
      assert.deepEqual(Object.keys(readJson(at('.devin/mcp_config.json')).mcpServers), ['server-name', 'verdigris']);
      const hooks = readJson(at('.devin/hooks.v1.json'));
      assert.deepEqual(Object.keys(hooks), ['PreToolUse', 'UserPromptSubmit', 'SessionStart'], 'the whole file is the hooks object');
      assert.deepEqual(commands(hooks.UserPromptSubmit), ['verdigris hook prompt']);
    },
  },
  {
    client: 'devin', scope: 'user',
    seed: [['devin/config.json', '.config/devin/config.json']],
    check: (at) => {
      const c = readJson(at('.config/devin/config.json'));
      assert.equal(c.model, 'default');
      assert.deepEqual(Object.keys(c.hooks), ['Stop', 'UserPromptSubmit', 'SessionStart']);
      assert.ok(readJson(at('.config/devin/mcp_config.json')).mcpServers.verdigris);
    },
  },
  {
    client: 'kiro', scope: 'project',
    seed: [['kiro/mcp.json', '.kiro/settings/mcp.json']],
    check: (at) => assert.deepEqual(Object.keys(readJson(at('.kiro/settings/mcp.json')).mcpServers), ['local-server-name', 'verdigris']),
  },
  {
    client: 'kiro', scope: 'user', seed: [],
    check: (at) => assert.ok(readJson(at('.kiro/settings/mcp.json')).mcpServers.verdigris),
  },
  {
    client: 'opencode', scope: 'project',
    seed: [['opencode/opencode.json', 'opencode.json']],
    check: (at) => {
      const c = readJson(at('opencode.json'));
      assert.equal(c.$schema, 'https://opencode.ai/config.json');
      assert.deepEqual(Object.keys(c.mcp.servers), ['my-server', 'verdigris']);
      assert.deepEqual(c.mcp.servers.verdigris, { type: 'local', command: ['verdigris', 'mcp'] });
    },
  },
  {
    client: 'opencode', scope: 'user', seed: [],
    check: (at) => assert.ok(readJson(at('.config/opencode/opencode.json')).mcp.servers.verdigris),
  },
  {
    client: 'roo', scope: 'project',
    seed: [['roo/mcp.json', '.roo/mcp.json']],
    check: (at) => {
      const s = readJson(at('.roo/mcp.json'));
      assert.deepEqual(s.mcpServers.server1.alwaysAllow, ['tool1']);
      assert.deepEqual(s.mcpServers.verdigris, { command: 'verdigris', args: ['mcp'] });
    },
  },
];

for (const c of cases) {
  test(`install ${c.client} at ${c.scope} scope previews, merges, backs up and is idempotent`, () => {
    const { home, project } = fresh();
    const base = c.scope === 'user' ? home : project;
    const at = (p: string) => join(base, p);
    for (const [from, to] of c.seed) seed(from, at(to));
    const before = files(base);
    const args = ['install', c.client, '--scope', c.scope];

    const preview = vg([...args, '--json'], project, home);
    assert.equal(preview.status, 0, preview.stderr);
    const planned = JSON.parse(preview.stdout);
    assert.equal(planned.applied, false);
    assert.ok(planned.files.length && planned.files.every((f: { state: string }) => f.state === 'preview'));
    assert.deepEqual(files(base), before, 'a preview writes nothing');

    const applied = vg([...args, '--apply', '--json'], project, home);
    assert.equal(applied.status, 0, applied.stderr);
    const written = JSON.parse(applied.stdout).files as { path: string; state: string; backup?: string }[];
    assert.ok(written.every((f) => f.state === 'written'));
    for (const f of written) {
      const seeded = c.seed.some(([, to]) => resolve(at(to)) === f.path);
      assert.equal(!!f.backup, seeded, `backup only for a file that existed: ${f.path}`);
      if (f.backup) assert.equal(readFileSync(f.backup, 'utf8'), readFileSync(join(fixtures, c.seed.find(([, to]) => resolve(at(to)) === f.path)![0]), 'utf8'));
    }
    c.check(at);

    const again = vg([...args, '--json'], project, home);
    assert.equal(again.status, 0, again.stderr);
    assert.ok(JSON.parse(again.stdout).files.every((f: { state: string }) => f.state === 'unchanged'), 'a second run changes nothing');
    const text = vg(args, project, home).stdout;
    assert.match(text, /Already configured/);
    assert.doesNotMatch(text, /Would/);
  });
}

test('install --list names every client with its scopes, hooks and the date its docs were checked', () => {
  const { home, project } = fresh();
  const list = JSON.parse(vg(['install', '--list', '--json'], project, home).stdout);
  assert.deepEqual(list.map((c: { id: string }) => c.id), ['claude', 'codex', 'gemini', 'copilot', 'cline', 'continue', 'devin', 'kiro', 'opencode', 'roo']);
  for (const c of list) assert.match(c.verified, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(list.find((c: { id: string }) => c.id === 'cline').scopes, ['user']);
  const text = vg(['install', '--list'], project, home).stdout;
  assert.match(text, /^codex +Codex CLI$/m);
  assert.match(text, /Any other MCP client/);
});

test('clients without command hooks install MCP only and say so in the preview', () => {
  const { home, project } = fresh();
  for (const client of ['copilot', 'continue', 'kiro', 'opencode', 'roo']) {
    const out = vg(['install', client], project, home).stdout;
    assert.match(out, /Note: MCP only: no hooks are installed for this client\./, client);
  }
  const user = vg(['install', 'cline'], project, home);
  assert.equal(user.status, 0, user.stderr);
  assert.match(user.stdout, /scope user|user scope/);
  assert.match(user.stdout, /MCP only/);
});

test('--rules adds a marked instructions block once, or a new rules file, and never overwrites one', () => {
  const { home, project } = fresh();
  writeFileSync(join(project, 'AGENTS.md'), '# Agents\n\nRun npm test before committing.\n');
  assert.equal(vg(['install', 'codex', '--rules', '--apply'], project, home).status, 0);
  const agents = readFileSync(join(project, 'AGENTS.md'), 'utf8');
  assert.ok(agents.startsWith('# Agents\n\nRun npm test before committing.\n\n<!-- verdigris:start -->\n## Verdigris memory'));
  assert.ok(agents.endsWith('<!-- verdigris:end -->\n'));
  assert.match(agents, /`search_knowledge`/);
  assert.equal(vg(['install', 'codex', '--rules', '--apply'], project, home).status, 0);
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), agents, 'the block is added once');
  assert.equal(vg(['install', 'opencode', '--rules', '--apply'], project, home).status, 0);
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), agents, 'a second client sharing AGENTS.md finds the block');

  assert.equal(vg(['install', 'kiro', '--rules', '--apply'], project, home).status, 0);
  assert.match(readFileSync(join(project, '.kiro/steering/verdigris.md'), 'utf8'), /^---\ninclusion: always\n---\n\n## Verdigris memory/);
  mkdirSync(join(home, 'Documents/Cline/Rules'), { recursive: true });
  writeFileSync(join(home, 'Documents/Cline/Rules/verdigris.md'), 'my own notes\n');
  const cline = JSON.parse(vg(['install', 'cline', '--rules', '--apply', '--json'], project, home).stdout);
  assert.equal(cline.files.find((f: { path: string }) => f.path.endsWith('verdigris.md')).note, 'exists with other content; left as it is');
  assert.equal(readFileSync(join(home, 'Documents/Cline/Rules/verdigris.md'), 'utf8'), 'my own notes\n');
  const roo = vg(['install', 'roo', '--rules'], project, home);
  assert.match(roo.stdout, /No instructions file is documented for Roo Code/);
  const continueRules = vg(['install', 'continue', '--rules', '--apply'], project, home);
  assert.equal(continueRules.status, 0);
  assert.match(readFileSync(join(project, '.continue/rules/verdigris.md'), 'utf8'), /alwaysApply: true/);

  // Without --rules no instructions file is touched.
  const { home: h2, project: p2 } = fresh();
  assert.equal(vg(['install', 'gemini', '--apply'], p2, h2).status, 0);
  assert.equal(existsSync(join(p2, 'GEMINI.md')), false);
});

test('conflicts and unreadable files stop the install before anything is written', () => {
  const { home, project } = fresh();
  const refuse = (args: string[], pattern: RegExp, cwd = project) => {
    const before = files(cwd);
    const r = vg(args, cwd, home);
    assert.equal(r.status, 4, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, pattern);
    assert.doesNotMatch(r.stderr, new RegExp(work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no paths in errors');
    assert.deepEqual(files(cwd), before, 'nothing written');
  };
  // A different verdigris server in one file stops the other file's write too.
  mkdirSync(join(project, '.gemini'));
  writeFileSync(join(project, '.gemini/settings.json'), '{"mcpServers":{"verdigris":{"command":"old-verdigris"}}}');
  refuse(['install', 'gemini', '--apply'], /settings\.json \(mcpServers\.verdigris\): conflicting server definition/);
  rmSync(join(project, '.gemini'), { recursive: true });

  mkdirSync(join(project, '.codex'));
  writeFileSync(join(project, '.codex/config.toml'), '[mcp_servers.verdigris]\ncommand = "other"\n');
  refuse(['install', 'codex', '--apply'], /config\.toml \(mcp_servers\): conflicting server definition/);
  writeFileSync(join(project, '.codex/config.toml'), 'mcp_servers.verdigris.command = "verdigris"\n');
  refuse(['install', 'codex', '--apply'], /cannot check; edit it by hand/);
  writeFileSync(join(project, '.codex/config.toml'), '[mcp_servers]\nverdigris = { command = "verdigris", args = ["mcp"] }\n');
  refuse(['install', 'codex', '--apply'], /cannot check/);
  rmSync(join(project, '.codex'), { recursive: true });

  writeFileSync(join(project, 'opencode.json'), '{"mcp":{"docs":{"type":"local","command":["docs"]}}}');
  refuse(['install', 'opencode', '--apply'], /older layout; move them under mcp\.servers first/);
  writeFileSync(join(project, 'opencode.json'), '// comment\n{}');
  refuse(['install', 'opencode', '--apply'], /invalid JSON \(comments are not supported/);
  rmSync(join(project, 'opencode.json'));

  mkdirSync(join(project, '.continue/mcpServers'), { recursive: true });
  writeFileSync(join(project, '.continue/mcpServers/verdigris.yaml'), 'name: Mine\n');
  refuse(['install', 'continue', '--apply'], /verdigris\.yaml \(mcpServers\): file exists with other content/);

  const scope = vg(['install', 'roo', '--scope', 'user'], project, home);
  assert.equal(scope.status, 2);
  assert.match(scope.stderr, /Roo Code is configured at project scope only/);
  assert.equal(vg(['install', 'claude'], home, home).status, 2, 'project scope refuses the home folder');
});

test('a failure part-way through rolls back every file already written', () => {
  const { home, project } = fresh();
  const cwd = process.cwd();
  process.chdir(project);
  try {
    seed('claude/mcp.json', join(project, '.mcp.json'));
    const original = readFileSync(join(project, '.mcp.json'), 'utf8');
    const { changes } = planInstall('claude', 'project', true);
    let renamed = 0;
    assert.throws(() => planChanges(changes, true, () => { if (++renamed === 2) throw new Error('disk full'); }),
      /settings\.json \(hooks\): could not install configuration; nothing was changed/);
    assert.equal(readFileSync(join(project, '.mcp.json'), 'utf8'), original, 'the first file is restored');
    assert.deepEqual(files(project), ['.mcp.json'], 'no new files, backups or temporary files remain');

    const report = planChanges(changes, true);
    assert.deepEqual(report.files.map((f) => f.state), ['written', 'written', 'written']);
    assert.deepEqual(files(project).filter((f) => !f.includes('.bak.')), ['.claude/settings.json', '.mcp.json', 'CLAUDE.md']);
  } finally { process.chdir(cwd); }
  void home;
});

test('Claude user rules preserve personal instructions in the user configuration folder', () => {
  const { home, project } = fresh();
  const file = join(home, '.claude', 'CLAUDE.md');
  seed('claude/personal.md', file);
  const before = readFileSync(file, 'utf8');
  const result = vg(['install', 'claude', '--scope', 'user', '--rules', '--apply'], project, home, { CLAUDE_CONFIG_DIR: '' });
  assert.equal(result.status, 0, result.stderr);
  const after = readFileSync(file, 'utf8');
  assert.ok(after.startsWith(before));
  assert.match(after, /<!-- verdigris:start -->/);
  assert.equal(existsSync(join(project, 'CLAUDE.md')), false);
});

test('Claude uses CLAUDE_CONFIG_DIR for all user configuration files', () => {
  const { home, project } = fresh();
  const config = join(home, 'profile');
  const r = vg(['install', 'claude', '--scope', 'user', '--rules', '--apply'], project, home, { CLAUDE_CONFIG_DIR: config });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(files(home), ['profile/.claude.json', 'profile/CLAUDE.md', 'profile/settings.json']);
});

test('an empty or blank VERDIGRIS_HOME means the default store, never the current folder', () => {
  for (const blank of ['', '   ']) {
    const { home, project } = fresh();
    const r = vg(['add-finding', 'billing', 'Invoices are numbered per year', '--json'], project, home, { VERDIGRIS_HOME: blank });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(project), [], 'nothing written where it ran');
    assert.match(readFileSync(join(home, '.verdigris', 'billing', 'FINDINGS.md'), 'utf8'), /Invoices are numbered per year/);
    const status = JSON.parse(vg(['status', '--json'], project, home, { VERDIGRIS_HOME: blank }).stdout);
    assert.equal(status.store, join('~', '.verdigris'), 'shown with the platform separator');
  }
});

test('blank client folder variables fall back to the default folders', () => {
  const blanks = { CLAUDE_CONFIG_DIR: ' ', CODEX_HOME: '', COPILOT_HOME: '\t', CLINE_MCP_SETTINGS_PATH: '  ' };
  const cases: [string, string][] = [['claude', '.claude.json'], ['codex', '.codex/config.toml'], ['copilot', '.copilot/mcp-config.json'], ['cline', '.cline/data/settings/cline_mcp_settings.json']];
  for (const [client, path] of cases) {
    const { home, project } = fresh();
    const r = vg(['install', client, '--scope', 'user', '--json'], project, home, blanks);
    assert.equal(r.status, 0, r.stderr);
    const paths = JSON.parse(r.stdout).files.map((f: { path: string }) => f.path);
    assert.ok(paths.includes(join(home, path)), `${client}: ${paths.join(', ')}`);
    assert.deepEqual(readdirSync(project), []);
  }
});

test('installer preserves concurrent edits during replacement and rollback', () => {
  const { project } = fresh();
  const a = join(project, 'a.json'), b = join(project, 'b.json');
  writeFileSync(a, '{}');
  const changes = [a, b].map(file => ({ kind: 'json' as const, file, key: 'hooks', edit: (d: Record<string, unknown>) => { d.hooks = {}; } }));
  assert.throws(() => planChanges(changes, true, () => writeFileSync(a, '{"theme":"dark"}')), /changed/);
  assert.equal(readFileSync(a, 'utf8'), '{"theme":"dark"}');
  assert.throws(() => planChanges(changes, true, file => {
    if (file === b) { writeFileSync(a, '{"theme":"blue"}'); writeFileSync(b, '{}'); }
  }), /changed/);
  assert.equal(readFileSync(a, 'utf8'), '{"theme":"blue"}');
  assert.equal(readFileSync(b, 'utf8'), '{}');
});

test('install preview reports a missing store without creating it', () => {
  const { home, project } = fresh();
  const store = join(home, 'new-store');
  const r = vg(['install', 'codex'], project, home, { VERDIGRIS_HOME: store });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(store), false);
  assert.match(r.stdout, /Would create.*store/);
});

test('Codex upgrades the previous server table once', () => {
  const { home, project } = fresh();
  const config = join(home, 'profile');
  mkdirSync(config);
  const file = join(config, 'config.toml');
  writeFileSync(file, '[mcp_servers.verdigris]\ncommand = "verdigris"\nargs = ["mcp"]\n\n[history]\npersistence = "none"\n');
  const args = ['install', 'codex', '--scope', 'user', '--apply', '--json'];
  for (const state of ['written', 'unchanged']) {
    const r = vg(args, project, home, { CODEX_HOME: config });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).files.find((f: {path: string}) => f.path === file).state, state);
  }
  assert.match(readFileSync(file, 'utf8'), /env_vars = \["VERDIGRIS_HOME"\]\n\n\[history\]/);
});

// A preview shows only what it would add. Everything already in a file, however
// unrelated, stays out of it: here a made-up secret is planted in every target file.
const SECRET = 'sk-planted-0123456789abcdef';
function plant(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  if (path.endsWith('.json')) {
    writeFileSync(path, JSON.stringify({
      token: SECRET,
      projects: { '/work': { env: { API_KEY: SECRET } } },
      mcpServers: { other: { command: 'other', env: { TOKEN: SECRET } } },
      mcp: { servers: { other: { type: 'local', command: ['other'], environment: { TOKEN: SECRET } } } },
      hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `echo ${SECRET}` }] }] },
    }, null, 2));
  } else if (path.endsWith('.toml')) writeFileSync(path, `[other]\ntoken = "${SECRET}"\n`);
  else if (path.endsWith('.md')) writeFileSync(path, `# Notes\n\nkey ${SECRET}\n`);
}

for (const [client, spec] of Object.entries((await import('../src/cli/clients.ts')).CLIENTS)) {
  for (const scope of Object.keys(spec.scopes)) {
    test(`install ${client} at ${scope} scope never previews existing values`, () => {
      const { home, project } = fresh();
      const args = ['install', client, '--scope', scope, '--rules', '--capture'];
      const empty = vg([...args, '--json'], project, home);
      assert.equal(empty.status, 0, empty.stderr);
      const paths = (JSON.parse(empty.stdout).files as { path: string }[]).map((f) => f.path);
      for (const p of paths) plant(p);
      for (const extra of [['--json'], []]) {
        const r = vg([...args, ...extra], project, home);
        assert.equal(r.status, 0, r.stderr);
        assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET), `${client} ${scope} ${extra}: ${r.stdout}`);
      }
      const applied = vg([...args, '--apply'], project, home);
      assert.equal(applied.status, 0, applied.stderr);
      for (const p of paths) if (existsSync(p) && !p.endsWith('.yaml')) assert.ok(readFileSync(p, 'utf8').includes(SECRET), 'apply keeps existing values');
      const again = vg(args, project, home);
      assert.match(again.stdout, /Nothing would change\./);
      assert.ok(!again.stdout.includes(SECRET));
    });
  }
}

test('a preview lists only the entries it adds, not preserved values of an existing verdigris entry', () => {
  const { home, project } = fresh();
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { token: SECRET }, mcpServers: { verdigris: { command: 'verdigris', args: ['mcp'], env: { VERDIGRIS_HOME: SECRET } } } }));
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { KEY: SECRET }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'verdigris hook prompt' }] }], SessionStart: [{ hooks: [{ type: 'command', command: 'verdigris hook session-start' }] }] } }));
  const r = vg(['install', 'claude', '--scope', 'user', '--capture', '--json'], project, home);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(SECRET));
  const files = JSON.parse(r.stdout).files;
  assert.deepEqual(files.map((f: { state: string }) => f.state), ['unchanged', 'preview']);
  assert.deepEqual(files[1].changes, [{ key: 'hooks.Stop', path: ['hooks', 'Stop'], value: [{ hooks: [{ type: 'command', command: 'verdigris hook stop' }] }] }]);
  assert.equal(files[1].create, false);
  const text = vg(['install', 'claude', '--scope', 'user', '--capture'], project, home).stdout;
  assert.match(text, /Already configured: .*\.claude\.json/);
  assert.match(text, /Would add to .*settings\.json:\n  hooks\.Stop: \[/);
  assert.ok(!text.includes(SECRET));
});

test('an existing hooks list previews only the appended item', () => {
  const { home, project } = fresh();
  const file = join(project, 'hooks.json');
  writeFileSync(file, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: SECRET }] }] } }));
  const r = vg(['init', '--settings', file, '--json'], project, home);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(SECRET));
  const preview = JSON.parse(r.stdout).files.find((f: { path: string }) => f.path === file);
  assert.deepEqual(preview.changes.map((c: { key: string }) => c.key), ['hooks.UserPromptSubmit[1]', 'hooks.SessionStart']);
});

test('a codex table from an older version previews only the added line', () => {
  const { home, project } = fresh();
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex', 'config.toml'), `secret = "${SECRET}"\n\n[mcp_servers.verdigris]\ncommand = "verdigris"\nargs = ["mcp"]\n`);
  const r = vg(['install', 'codex', '--scope', 'user', '--json'], project, home);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(SECRET));
  const toml = JSON.parse(r.stdout).files.find((f: { path: string }) => f.path.endsWith('config.toml'));
  assert.equal(toml.text, '[mcp_servers.verdigris]\nenv_vars = ["VERDIGRIS_HOME"]\n');
});
