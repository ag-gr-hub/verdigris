import type { Store } from '../core/types.js';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object');
  return value as Record<string, unknown>;
}

function section(parent: Record<string, unknown>, key: string) {
  if (!(key in parent)) parent[key] = {};
  return object(parent[key]);
}

export async function initialize(store: Store, apply: boolean, settings?: string, mcpConfig = '.mcp.json') {
  const { root } = store;
  const { gitInit, gitCommitAll } = await import('../core/git.js');
  mkdirSync(root, { recursive: true });
  await gitInit(root);
  if (spawnSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' }).status !== 0) {
    if (!existsSync(join(root, '.gitignore'))) store.reindex();
    await gitCommitAll(root, 'initial store');
  }
  const plans = new Map<string, { original?: string; data: Record<string, unknown>; mode: number }>();
  function config(file: string) {
    const path = resolve(file);
    const known = plans.get(path);
    if (known) return known.data;
    const exists = existsSync(path);
    if (exists && !lstatSync(path).isFile()) throw new Error('Expected regular file: ' + path);
    const original = exists ? readFileSync(path, 'utf8') : undefined;
    const data = original === undefined ? {} : object(JSON.parse(original));
    plans.set(path, { original, data, mode: exists ? lstatSync(path).mode & 0o777 : 0o600 });
    return data;
  }
  const servers = section(config(mcpConfig), 'mcpServers');
  if ('verdigris' in servers) {
    const existing = object(servers.verdigris);
    if (existing.command !== 'verdigris' || JSON.stringify(existing.args) !== '["mcp"]') {
      throw new Error('Conflicting verdigris server in ' + mcpConfig);
    }
  } else servers.verdigris = { command: 'verdigris', args: ['mcp'] };
  if (settings) {
    const hooks = section(config(settings), 'hooks');
    for (const [event, action] of Object.entries({ UserPromptSubmit: 'prompt', SessionStart: 'session-start', Stop: 'stop' })) {
      if (!(event in hooks)) hooks[event] = [];
      const groups = hooks[event];
      if (!Array.isArray(groups)) throw new Error('Expected hook array for ' + event);
      const command = 'verdigris hook ' + action;
      const registered = groups.some(g => !g?.matcher && Array.isArray(g?.hooks) && g.hooks.some((h: any) => h?.type === 'command' && h.command === command));
      if (!registered) groups.push({ hooks: [{ type: 'command', command }] });
    }
  }
  for (const [path, { original, data, mode }] of plans) {
    if (original !== undefined && JSON.stringify(JSON.parse(original)) === JSON.stringify(data)) {
      console.log('Already configured: ' + path);
      continue;
    }
    const rendered = JSON.stringify(data, null, 2) + '\n';
    console.log((apply ? 'Applying ' : 'Would write ') + path + '\n' + rendered.trimEnd());
    if (!apply) continue;
    mkdirSync(dirname(path), { recursive: true });
    const suffix = randomUUID();
    if (original !== undefined) {
      const backup = path + '.bak.' + suffix;
      writeFileSync(backup, original, { flag: 'wx', mode });
      console.log('Backup: ' + backup);
    }
    const tmp = path + '.tmp.' + suffix;
    try {
      writeFileSync(tmp, rendered, { flag: 'wx', mode });
      renameSync(tmp, path);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }
}
