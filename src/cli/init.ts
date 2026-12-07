import type { Store } from '../core/types.ts';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { SurfaceError } from './errors.ts';

type Config = Record<string, unknown>;
interface Plan {
  path: string; file: string; key: string; data: Config; original?: string; mode: number;
  rendered?: string; tmp?: string; backup?: string; installed?: boolean;
}

function problem(file: string, key: string, message: string, status = 4) {
  return new SurfaceError(basename(file).replace(/[\\/\r\n]/g, '_') + ' (' + key + '): ' + message, status);
}

function object(value: unknown, file: string, key: string): Config {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw problem(file, key, 'expected a JSON object');
  return value as Config;
}

function section(plan: Plan, key: string) {
  if (!(key in plan.data)) plan.data[key] = {};
  return object(plan.data[key], plan.file, key);
}

function target(file: string): string {
  let path = resolve(file);
  for (let i = 0; i < 40; i++) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      const parent = dirname(path);
      return existsSync(parent) ? join(realpathSync(parent), basename(path)) : path;
    }
    if (!stat.isSymbolicLink()) return realpathSync(path);
    path = resolve(dirname(path), readlinkSync(path));
  }
  throw new Error('Too many links');
}

function install(plans: Plan[]) {
  let active: Plan | undefined;
  try {
    for (const plan of plans) {
      active = plan;
      mkdirSync(dirname(plan.path), { recursive: true });
      const suffix = randomUUID();
      plan.tmp = plan.path + '.tmp.' + suffix;
      writeFileSync(plan.tmp, plan.rendered!, { flag: 'wx', mode: plan.mode });
      if (plan.original !== undefined) {
        plan.backup = plan.path + '.bak.' + suffix;
        writeFileSync(plan.backup, plan.original, { flag: 'wx', mode: plan.mode });
      }
    }
    for (const plan of plans) {
      active = plan;
      renameSync(plan.tmp!, plan.path);
      plan.installed = true;
    }
  } catch {
    let rollbackFailure: Plan | undefined;
    for (const plan of [...plans].reverse()) {
      try {
        if (plan.installed && plan.backup) renameSync(plan.backup, plan.path);
        else if (plan.installed) rmSync(plan.path);
        else if (plan.backup) rmSync(plan.backup, { force: true });
      } catch { rollbackFailure = plan; }
    }
    if (rollbackFailure) throw problem(rollbackFailure.file, rollbackFailure.key, 'rollback failed; inspect backup', 1);
    throw problem(active!.file, active!.key, 'could not install configuration', 1);
  } finally {
    for (const plan of plans) if (plan.tmp) rmSync(plan.tmp, { force: true });
  }
}

export async function initialize(store: Store, apply: boolean, settings?: string, mcpConfig?: string): Promise<InitReport> {
  const plans = new Map<string, Plan>();
  function config(file: string, key: string): Plan {
    try {
      const path = target(file);
      const known = plans.get(path);
      if (known) { known.key += ', ' + key; return known; }
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && !stat.isFile()) throw problem(file, key, 'expected a regular file');
      const original = stat && readFileSync(path, 'utf8');
      let parsed: unknown = {};
      if (original !== undefined) {
        try { parsed = JSON.parse(original); } catch { throw problem(file, key, 'invalid JSON'); }
      }
      const plan = { path, file, key, original, data: object(parsed, file, key), mode: stat ? stat.mode & 0o777 : 0o600 };
      plans.set(path, plan);
      return plan;
    } catch (error) {
      if (error instanceof SurfaceError) throw error;
      throw problem(file, key, 'could not read configuration', 1);
    }
  }
  const mcp = config(mcpConfig ?? '.mcp.json', 'mcpServers');
  if (!mcpConfig && (realpathSync(process.cwd()) === realpathSync(homedir()) || dirname(mcp.path) === realpathSync(homedir()))) {
    const warning = 'Home directory configuration requires an explicit --mcp-config.';
    if (apply) throw problem(mcp.file, mcp.key, 'Warning: ' + warning);
    console.error('Warning: ' + warning);
  }
  const servers = section(mcp, 'mcpServers');
  if ('verdigris' in servers) {
    const existing = object(servers.verdigris, mcp.file, 'mcpServers.verdigris');
    if (existing.command !== 'verdigris' || JSON.stringify(existing.args) !== '["mcp"]') {
      throw problem(mcp.file, 'mcpServers.verdigris', 'conflicting server definition');
    }
  } else servers.verdigris = { command: 'verdigris', args: ['mcp'] };
  if (settings) {
    const plan = config(settings, 'hooks');
    const hooks = section(plan, 'hooks');
    for (const [event, action] of Object.entries({ UserPromptSubmit: 'prompt', SessionStart: 'session-start' })) {
      if (!(event in hooks)) hooks[event] = [];
      const groups = hooks[event];
      if (!Array.isArray(groups)) throw problem(settings, 'hooks.' + event, 'expected an array');
      const command = 'verdigris hook ' + action;
      const registered = groups.some(g => !g?.matcher && Array.isArray(g?.hooks) && g.hooks.some((h: any) => h?.type === 'command' && h.command === command));
      if (!registered) groups.push({ hooks: [{ type: 'command', command }] });
    }
  }
  const { root } = store;
  const { gitInit, gitCommitAll } = await import('../core/git.ts');
  mkdirSync(root, { recursive: true });
  const hadRepo = existsSync(join(root, '.git'));
  gitInit(root);
  let committed = false;
  if (spawnSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' }).status !== 0) {
    if (!existsSync(join(root, '.gitignore'))) store.reindex();
    gitCommitAll(root, 'initial store');
    committed = true;
  }
  const files: InitFile[] = [];
  const changed: Plan[] = [];
  for (const plan of plans.values()) {
    if (plan.original !== undefined && JSON.stringify(JSON.parse(plan.original)) === JSON.stringify(plan.data)) {
      files.push({ path: plan.path, state: 'unchanged' });
      continue;
    }
    plan.rendered = JSON.stringify(plan.data, null, 2) + '\n';
    changed.push(plan);
  }
  if (apply) install(changed);
  for (const plan of changed) {
    files.push(apply
      ? { path: plan.path, state: 'written', ...(plan.backup && { backup: plan.backup }) }
      : { path: plan.path, state: 'preview', content: plan.data });
  }
  return { store: root, git: { created: !hadRepo, committed }, applied: apply, files };
}

export interface InitFile {
  path: string;
  state: 'unchanged' | 'preview' | 'written';
  backup?: string;
  content?: Config;
}
export type InitReport = { store: string; git: { created: boolean; committed: boolean }; applied: boolean; files: InitFile[] };

export function describeInit(report: InitReport): string {
  const lines: string[] = [];
  for (const file of report.files) {
    if (file.state === 'unchanged') lines.push('Already configured: ' + file.path);
    else if (file.state === 'written') {
      lines.push('Configured: ' + file.path);
      if (file.backup) lines.push('Backup: ' + file.backup);
    } else lines.push('Would write ' + file.path, JSON.stringify(file.content, null, 2));
  }
  if (!report.applied && report.files.some((f) => f.state === 'preview')) lines.push('Run again with --apply to write these files.');
  return lines.join('\n');
}

// Where each supported client reads its MCP servers and hooks. Project scope writes
// into the current folder; user scope into the home directory.
export const CLIENTS = {
  claude: {
    name: 'claude',
    project: { mcp: '.mcp.json', settings: join('.claude', 'settings.json') },
    user: { mcp: '.claude.json', settings: join('.claude', 'settings.json') },
  },
} as const;
export type ClientName = keyof typeof CLIENTS;
export type Scope = 'project' | 'user';

export function clientPaths(client: string, scope: string): { mcp: string; settings: string } {
  if (!(client in CLIENTS)) throw new SurfaceError(`Unknown client "${client}". Known clients: ${Object.keys(CLIENTS).join(', ')}.`, 2);
  if (scope !== 'project' && scope !== 'user') throw new SurfaceError('--scope must be project or user.', 2);
  const spec = CLIENTS[client as ClientName][scope];
  const base = scope === 'user' ? homedir() : process.cwd();
  if (scope === 'project' && realpathSync(base) === realpathSync(homedir())) {
    throw new SurfaceError('Run this from a project folder, or use --scope user to configure every project.', 2);
  }
  return { mcp: join(base, spec.mcp), settings: join(base, spec.settings) };
}
