// Writes agent configuration: merges JSON, appends a TOML table, adds a marked block
// to an instructions file or creates a new file. Every change is planned first and
// shown as a preview; with apply, all files are written or none are, and each file
// that already existed is backed up beside itself.

import type { Store } from '../core/types.ts';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, statSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { renameWithRetry, withLock } from '../core/files.ts';
import { SurfaceError } from './errors.ts';

type Config = Record<string, unknown>;

// One change to one file. Several JSON changes to the same file are merged into one write.
export type Change =
  | { kind: 'json'; file: string; key: string; edit: (data: Config, file: string) => void }
  | { kind: 'toml-mcp'; file: string; key: string }
  | { kind: 'create'; file: string; key: string; content: string; existing: 'error' | 'keep' }
  | { kind: 'block'; file: string; key: string; content: string };

interface Plan {
  path: string; file: string; key: string; original?: string; mode: number;
  originalVersion?: string; installedVersion?: string;
  data?: Config; text?: string; added?: string; kept?: boolean;
  rendered?: string; tmp?: string; backup?: string; installed?: boolean;
}

export const MCP_COMMAND = 'verdigris';
export const MCP_ARGS = ['mcp'];
export const BLOCK_START = '<!-- verdigris:start -->';
export const BLOCK_END = '<!-- verdigris:end -->';

export function problem(file: string, key: string, message: string, status = 4) {
  return new SurfaceError(basename(file).replace(/[\\/\r\n]/g, '_') + ' (' + key + '): ' + message, status);
}

export function object(value: unknown, file: string, key: string): Config {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw problem(file, key, 'expected a JSON object');
  return value as Config;
}

// The object at a dotted path, created when missing.
export function section(data: Config, keys: string[], file: string): Config {
  let node = data;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    if (!(k in node)) node[k] = {};
    node = object(node[k], file, keys.slice(0, i + 1).join('.'));
  }
  return node;
}

// Adds the verdigris server under keys, or accepts one already there that runs the
// same command. A different definition is a conflict for the user to settle.
export function mcpEdit(keys: string[], entry: Config, same: (existing: Config) => boolean) {
  return (data: Config, file: string) => {
    const servers = section(data, keys, file);
    const key = [...keys, 'verdigris'].join('.');
    if ('verdigris' in servers) {
      if (!same(object(servers.verdigris, file, key))) throw problem(file, key, 'conflicting server definition');
    } else servers.verdigris = entry;
  };
}

export const runsVerdigris = (e: Config) => e.command === MCP_COMMAND && JSON.stringify(e.args) === JSON.stringify(MCP_ARGS);

// Adds one command hook per event, in the matcher-group shape these hosts share:
// { EVENT: [ { hooks: [ { type: "command", command } ] } ] }.
export function hooksEdit(keys: string[], events: Record<string, string>) {
  return (data: Config, file: string) => {
    const hooks = section(data, keys, file);
    for (const [event, action] of Object.entries(events)) {
      if (!(event in hooks)) hooks[event] = [];
      const groups = hooks[event];
      const where = [...keys, event].join('.');
      if (!Array.isArray(groups)) throw problem(file, where, 'expected an array');
      const command = 'verdigris hook ' + action;
      const registered = groups.some(g => !g?.matcher && Array.isArray(g?.hooks) && g.hooks.some((h: any) => h?.type === 'command' && h.command === command));
      if (!registered) groups.push({ hooks: [{ type: 'command', command }] });
    }
  };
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

// The nearest part of the path that exists must be a folder (or the file itself).
function inFolder(path: string): boolean {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const stat = statSync(dir, { throwIfNoEntry: false });
    if (stat) return stat.isDirectory();
    if (dirname(dir) === dir) return true;
  }
}

function version(path: string): string | undefined {
  const st = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return st && [st.dev, st.ino, st.mode, st.size, st.mtimeNs].join('/');
}

function matches(plan: Plan, expected: string | undefined, expectedVersion: string | undefined): boolean {
  if (target(plan.file) !== plan.path || version(plan.path) !== expectedVersion) return false;
  const stat = lstatSync(plan.path, { throwIfNoEntry: false });
  return stat ? stat.isFile() && readFileSync(plan.path, 'utf8') === expected : expected === undefined;
}

function install(plans: Plan[], beforeRename?: (path: string) => void) {
  let active: Plan | undefined;
  try {
    for (const plan of plans) {
      active = plan;
      mkdirSync(dirname(plan.path), { recursive: true });
      const suffix = randomUUID();
      plan.tmp = plan.path + '.tmp.' + suffix;
      writeFileSync(plan.tmp, plan.rendered!, { flag: 'wx', mode: plan.mode });
      plan.installedVersion = version(plan.tmp);
      if (plan.original !== undefined) {
        plan.backup = plan.path + '.bak.' + suffix;
        writeFileSync(plan.backup, plan.original, { flag: 'wx', mode: plan.mode });
      }
    }
    for (const plan of plans) {
      active = plan;
      beforeRename?.(plan.path);
      if (!matches(plan, plan.original, plan.originalVersion)) throw problem(plan.file, plan.key, 'configuration changed during install', 5);
      renameWithRetry(plan.tmp!, plan.path);
      plan.installed = true;
    }
  } catch (error) {
    let rollbackFailure: Plan | undefined;
    for (const plan of [...plans].reverse()) {
      try {
        if (plan.installed && !matches(plan, plan.rendered, plan.installedVersion)) {
          rollbackFailure = plan;
          continue;
        }
        if (plan.installed && plan.backup) renameWithRetry(plan.backup, plan.path);
        else if (plan.installed) rmSync(plan.path);
        else if (plan.backup) rmSync(plan.backup, { force: true });
      } catch { rollbackFailure = plan; }
    }
    if (rollbackFailure) throw problem(rollbackFailure.file, rollbackFailure.key, 'rollback incomplete; configuration may have changed; inspect backup', 1);
    if (error instanceof SurfaceError) throw error;
    throw problem(active!.file, active!.key, 'could not install configuration; nothing was changed', 1);
  } finally {
    // Cleanup never replaces the error that explains what went wrong.
    for (const plan of plans) if (plan.tmp) try { rmSync(plan.tmp, { force: true }); } catch { /* left for the user */ }
  }
}

// TOML is not parsed here: the server goes in as a new table at the end of the file,
// and only when the file does not already name it. A table written exactly as this
// one counts as installed; any other mention of the server is left for the user.
const TOML_HEADER = /^\s*\[\s*(?:mcp_servers|"mcp_servers")\s*\.\s*(?:verdigris|"verdigris")\s*\]\s*(?:#.*)?$/;
export function tomlTable(): string {
  return `[mcp_servers.verdigris]\ncommand = ${JSON.stringify(MCP_COMMAND)}\nargs = ${JSON.stringify(MCP_ARGS).replace(/,/g, ', ')}\nenv_vars = ["VERDIGRIS_HOME"]\n`;
}
function tomlMcp(text: string, file: string, key: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => TOML_HEADER.test(l));
  if (at >= 0) {
    const body: string[] = [];
    for (const l of lines.slice(at + 1)) { if (/^\s*\[/.test(l)) break; if (l.trim() && !l.trim().startsWith('#')) body.push(l.replace(/\s+/g, '')); }
    const want = tomlTable().split('\n').slice(1).filter(Boolean).map((l) => l.replace(/\s+/g, ''));
    if (body.length === want.length && body.every((l, i) => l === want[i])) return undefined;
    if (body.length === 2 && body.every((line, i) => line === want[i])) {
      const argsLine = lines.findIndex((line, index) => index > at && /^\s*args\s*=/.test(line));
      lines.splice(argsLine + 1, 0, 'env_vars = ["VERDIGRIS_HOME"]');
      return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
    }
    throw problem(file, key, 'conflicting server definition');
  }
  let table = '';
  for (const l of lines) {
    const h = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?/.exec(l);
    if (h) { table = h[1]!.replace(/["'\s]/g, ''); continue; }
    const k = /^\s*([A-Za-z0-9_."' -]+?)\s*=/.exec(l)?.[1]?.replace(/["'\s]/g, '');
    if (!k) continue;
    const full = table ? `${table}.${k}` : k;
    if (full === 'mcp_servers.verdigris' || full.startsWith('mcp_servers.verdigris.')) {
      throw problem(file, key, 'server already defined in a form vg cannot check; edit it by hand');
    }
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const sep = !text.length || text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
  return text + sep + tomlTable().replaceAll('\n', eol);
}

function block(content: string): string {
  return `${BLOCK_START}\n${content.trim()}\n${BLOCK_END}\n`;
}

// One entry a preview would add or alter, by its place in the file. Only the new
// value is given: nothing already in the file is repeated.
export interface JsonChange { key: string; path: (string | number)[]; value: unknown }

export interface InitFile {
  path: string;
  state: 'unchanged' | 'preview' | 'written';
  backup?: string;
  create?: boolean;           // preview: the file does not exist yet
  changes?: JsonChange[];     // preview of a JSON file
  text?: string;              // preview of a text file: only the text added
  note?: string;
}

function keyName(path: (string | number)[]): string {
  return path.map((p, i) => typeof p === 'number' ? `[${p}]`
    : /^[A-Za-z_$][\w$-]*$/.test(p) ? (i ? '.' : '') + p : `[${JSON.stringify(p)}]`).join('');
}

const isObject = (v: unknown): v is Config => !!v && typeof v === 'object' && !Array.isArray(v);

// What edits did to a JSON document: keys added, items appended, values replaced.
// Values that were already there and stay the same are never part of the result.
export function jsonChanges(before: unknown, after: unknown, path: (string | number)[] = []): JsonChange[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (isObject(before) && isObject(after)) {
    const out: JsonChange[] = [];
    for (const k of Object.keys(after)) {
      out.push(...(k in before ? jsonChanges(before[k], after[k], [...path, k]) : [{ key: keyName([...path, k]), path: [...path, k], value: after[k] }]));
    }
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after) && after.length >= before.length
    && before.every((v, i) => JSON.stringify(v) === JSON.stringify(after[i]))) {
    return after.slice(before.length).map((value, i) => ({ key: keyName([...path, before.length + i]), path: [...path, before.length + i], value }));
  }
  return [{ key: keyName(path), path, value: after }];
}
export interface ChangeReport { applied: boolean; files: InitFile[] }

// beforeRename lets tests fail a write part-way to check the rollback.
export function planChanges(changes: Change[], apply: boolean, beforeRename?: (path: string) => void): ChangeReport {
  const plans = new Map<string, Plan>();
  const order: Plan[] = [];
  function open(file: string, key: string, mode: number): Plan {
    try {
      // Windows reports a path below a regular file as missing, so check the folders first.
      if (!inFolder(resolve(file))) throw problem(file, key, 'a folder on its path is a file', 1);
      const path = target(file);
      const known = plans.get(path);
      if (known) { if (!known.key.split(', ').includes(key)) known.key += ', ' + key; return known; }
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && !stat.isFile()) throw problem(file, key, 'expected a regular file');
      const originalVersion = version(path);
      const original = stat ? readFileSync(path, 'utf8') : undefined;
      const plan: Plan = { path, file, key, originalVersion, mode: stat ? stat.mode & 0o777 : mode, ...(original !== undefined ? { original } : {}) };
      plans.set(path, plan);
      order.push(plan);
      return plan;
    } catch (error) {
      if (error instanceof SurfaceError) throw error;
      throw problem(file, key, 'could not read configuration', 1);
    }
  }
  for (const change of changes) {
    if (change.kind === 'json') {
      const plan = open(change.file, change.key, 0o600);
      if (plan.text !== undefined) throw problem(change.file, change.key, 'file planned twice in different formats', 1);
      if (!plan.data) {
        let parsed: unknown = {};
        if (plan.original !== undefined && plan.original.trim()) {
          try { parsed = JSON.parse(plan.original); } catch { throw problem(change.file, change.key, 'invalid JSON (comments are not supported; edit this file by hand)'); }
        }
        plan.data = object(parsed, change.file, change.key);
      }
      change.edit(plan.data, change.file);
      continue;
    }
    const plan = open(change.file, change.key, change.kind === 'toml-mcp' ? 0o600 : 0o644);
    if (plan.data || plan.text !== undefined) throw problem(change.file, change.key, 'file planned twice', 1);
    const before = plan.original ?? '';
    if (change.kind === 'toml-mcp') {
      const next = tomlMcp(before, change.file, change.key);
      plan.text = next ?? before;
      if (next !== undefined) plan.added = before.split(/\r?\n/).some((l) => TOML_HEADER.test(l))
        ? '[mcp_servers.verdigris]\nenv_vars = ["VERDIGRIS_HOME"]\n'
        : tomlTable();
    } else if (change.kind === 'create') {
      if (plan.original === undefined || plan.original === change.content) plan.text = change.content;
      else if (change.existing === 'keep') { plan.text = before; plan.kept = true; }
      else throw problem(change.file, change.key, 'file exists with other content; remove or edit it by hand');
      if (plan.original === undefined) plan.added = change.content;
    } else {
      if (before.includes(BLOCK_START)) plan.text = before;
      else {
        plan.added = block(change.content);
        plan.text = before + (!before.length ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n') + plan.added;
      }
    }
  }

  const files: InitFile[] = [];
  const changed: Plan[] = [];
  for (const plan of order) {
    const rendered = plan.data ? JSON.stringify(plan.data, null, 2) + '\n' : plan.text!;
    const same = plan.original !== undefined && (plan.data
      ? JSON.stringify(plan.original.trim() ? JSON.parse(plan.original) : {}) === JSON.stringify(plan.data)
      : plan.original === rendered);
    if (same) {
      files.push({ path: plan.path, state: 'unchanged', ...(plan.kept ? { note: 'exists with other content; left as it is' } : {}) });
      continue;
    }
    plan.rendered = rendered;
    changed.push(plan);
  }
  if (apply) {
    const paths = changed.map(p => p.path).sort();
    function lockNext(index: number): void {
      if (index === paths.length) install(changed, beforeRename);
      else withLock(paths[index]!, () => lockNext(index + 1));
    }
    lockNext(0);
  }
  for (const plan of changed) {
    files.push(apply
      ? { path: plan.path, state: 'written', ...(plan.backup && { backup: plan.backup }) }
      : { path: plan.path, state: 'preview', create: plan.original === undefined, ...(plan.data
        ? { changes: jsonChanges(plan.original?.trim() ? JSON.parse(plan.original) : {}, plan.data) }
        : { text: plan.added ?? '' }) });
  }
  return { applied: apply, files };
}

// The store needs Git before any client can sync it.
async function prepareStore(store: Store) {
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
  return { store: root, git: { created: !hadRepo, committed } };
}

export type InitReport = { wouldCreateStore?: boolean; store: string; git: { created: boolean; committed: boolean }; applied: boolean; files: InitFile[]; notes?: string[] };

export async function runChanges(store: Store, changes: Change[], apply: boolean, installPreview = true): Promise<InitReport> {
  // Plan first: a refused file stops everything before the store is touched.
  const preview = planChanges(changes, false);
  if (!apply && installPreview) return { ...preview, store: store.root, wouldCreateStore: !existsSync(store.root), git: { created: false, committed: false } };
  const base = await prepareStore(store);
  return { ...base, ...(apply ? planChanges(changes, true) : preview) };
}

// vg init: the MCP file and, optionally, a settings file with the two hooks.
export async function initialize(store: Store, apply: boolean, settings?: string, mcpConfig?: string): Promise<InitReport> {
  const mcpFile = mcpConfig ?? '.mcp.json';
  if (!mcpConfig) {
    const inHome = realpathSync.native(process.cwd()) === realpathSync.native(homedir());
    if (inHome) {
      const warning = 'Home directory configuration requires an explicit --mcp-config.';
      if (apply) throw problem(mcpFile, 'mcpServers', 'Warning: ' + warning);
      console.error('Warning: ' + warning);
    }
  }
  const changes: Change[] = [{ kind: 'json', file: mcpFile, key: 'mcpServers', edit: mcpEdit(['mcpServers'], { command: MCP_COMMAND, args: MCP_ARGS }, runsVerdigris) }];
  if (settings) changes.push({ kind: 'json', file: settings, key: 'hooks', edit: hooksEdit(['hooks'], { UserPromptSubmit: 'prompt', SessionStart: 'session-start' }) });
  return runChanges(store, changes, apply, false);
}

const indent = (text: string) => text.split('\n').map((l) => '  ' + l).join('\n');

export function describeInit(report: InitReport): string {
  const lines: string[] = [];
  if (report.wouldCreateStore) lines.push('Would create the store: ' + report.store);
  for (const file of report.files) {
    if (file.state === 'unchanged') lines.push('Already configured: ' + file.path + (file.note ? ` (${file.note})` : ''));
    else if (file.state === 'written') {
      lines.push('Configured: ' + file.path);
      if (file.backup) lines.push('Backup: ' + file.backup);
    } else if (file.changes) {
      lines.push((file.create ? 'Would create ' : 'Would add to ') + file.path + ':');
      for (const c of file.changes) lines.push(indent(c.key + ': ' + JSON.stringify(c.value, null, 2)));
    } else lines.push((file.create ? 'Would create ' : 'Would add to ') + file.path + ':', indent((file.text ?? '').replace(/\n$/, '')));
  }
  if (!report.applied && report.files.length && report.files.every((f) => f.state === 'unchanged')) lines.push('Nothing would change.');
  for (const note of report.notes ?? []) lines.push('Note: ' + note);
  if (!report.applied && report.files.some((f) => f.state === 'preview')) lines.push('Run again with --apply to write these files.');
  return lines.join('\n');
}
