// Findings linked to files in a Git repository, and whether those files changed since.
//
// A finding can name paths, relative to the top of its project's repository, and the commit
// it was true at. When the store knows where the project's repository is on this machine,
// Git says whether any of those paths changed or were deleted between that commit and HEAD.
// Paths are checked twice: by their spelling when they are stored (relative, no "..", no
// drive or root), and on disk against the repository, following links, when a repository
// is known. Nothing outside the repository is read, and no absolute path is stored or shown.

import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { VerdigrisError } from './validate.ts';

export const MAX_PATHS = 20;
export const MAX_PATH = 300;

export interface Staleness {
  commit: string;        // the commit the finding is linked to
  changed: string[];     // paths changed since then
  deleted: string[];     // paths deleted since then
}

// A repository-relative path in Git's spelling, or an INVALID error saying why not.
export function cleanPath(input: unknown): string {
  if (typeof input !== 'string') throw new VerdigrisError('INVALID', 'a path must be text');
  const raw = input.trim().replace(/\\/g, '/');
  if (!raw) throw new VerdigrisError('INVALID', 'a path is empty');
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new VerdigrisError('INVALID', 'a path has a control character in it');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('~')) {
    throw new VerdigrisError('INVALID', 'paths must be relative to the top of the repository, not absolute');
  }
  const parts = raw.split('/').filter((p) => p && p !== '.');
  if (parts.includes('..')) throw new VerdigrisError('INVALID', 'a path may not leave the repository with ..');
  if (parts[0]?.toLowerCase() === '.git') throw new VerdigrisError('INVALID', 'a path may not point into .git');
  const path = parts.join('/');
  if (!path) throw new VerdigrisError('INVALID', 'a path names the repository itself; name a file or folder in it');
  if (path.length > MAX_PATH) throw new VerdigrisError('INVALID', `a path is longer than ${MAX_PATH} characters`);
  return path;
}

export function cleanPaths(input: unknown): string[] {
  if (!Array.isArray(input)) throw new VerdigrisError('INVALID', 'paths must be a list');
  const out = [...new Set(input.map(cleanPath))];
  if (out.length > MAX_PATHS) throw new VerdigrisError('INVALID', `a finding links at most ${MAX_PATHS} paths`);
  return out;
}

export function cleanCommit(input: unknown): string {
  if (typeof input !== 'string' || !/^[0-9a-f]{7,40}$/i.test(input.trim())) {
    throw new VerdigrisError('INVALID', 'a commit must be 7 to 40 hexadecimal digits');
  }
  return input.trim().toLowerCase();
}

function git(repo: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: repo, encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    });
  } catch {
    return undefined;
  }
}

// The top folder of the work tree holding dir, resolved through links.
export function repoTop(dir: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  const top = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
  return top ? realpathSync.native(top) : undefined;
}

export function repoHead(repo: string): string | undefined {
  return git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])?.trim() || undefined;
}

// The full id of a commit the repository has, or undefined.
export function resolveCommit(repo: string, commit: string): string | undefined {
  return git(repo, ['rev-parse', '--verify', '--quiet', commit + '^{commit}'])?.trim() || undefined;
}

// True when the path stays inside the repository once links are followed. A path that does
// not exist yet is judged by the nearest folder above it that does.
export function insideRepo(repo: string, path: string): boolean {
  const top = realpathSync.native(repo);
  let at = join(top, ...path.split('/'));
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const real = realpathSync.native(at);
  const rel = relative(top, real);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

// Literal pathspecs, so a file named "*.ts" means that file and not every .ts file.
const literal = (p: string) => ':(literal)' + p;

interface Diff { touched: Map<string, 'changed' | 'deleted'>; gone: Map<string, boolean> }

// A long-running viewer asks again on every refresh; the answer only changes with HEAD.
const cache = new Map<string, Diff | null>();

// What changed under paths between commit and head, or null when Git cannot say.
function diff(repo: string, head: string, commit: string, paths: string[]): Diff | null {
  const full = resolveCommit(repo, commit);
  if (!full) return null;
  const touched = new Map<string, 'changed' | 'deleted'>();
  if (full !== head) {
    const raw = git(repo, ['diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', full, head, '--', ...paths.map(literal)]);
    if (raw === undefined) return null;
    const parts = raw.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) touched.set(parts[i + 1]!, parts[i]!.startsWith('D') ? 'deleted' : 'changed');
  }
  return { touched, gone: new Map() };
}

// Staleness for each linked finding, by id. A finding whose commit the repository does not
// have, or that Git cannot check, is left out: unknown is not stale.
export function checkLinks(repo: string, findings: { id: string; paths?: string[]; commit?: string }[]): Map<string, Staleness> {
  const out = new Map<string, Staleness>();
  const byCommit = new Map<string, { id: string; paths: string[] }[]>();
  for (const f of findings) {
    if (!f.commit || !f.paths?.length) continue;
    const list = byCommit.get(f.commit) ?? [];
    list.push({ id: f.id, paths: f.paths });
    byCommit.set(f.commit, list);
  }
  if (!byCommit.size) return out;
  const head = repoHead(repo);
  if (!head) return out;
  for (const [commit, list] of byCommit) {
    const paths = [...new Set(list.flatMap((f) => f.paths))].sort();
    const key = [repo, head, commit, ...paths].join('\0');
    let known = cache.get(key);
    if (known === undefined) {
      known = diff(repo, head, commit, paths);
      if (cache.size >= 5000) cache.clear();
      cache.set(key, known);
    }
    if (!known) continue;
    const { touched, gone } = known;
    const isGone = (p: string) => {
      if (!gone.has(p)) gone.set(p, git(repo, ['cat-file', '-e', `${head}:${p}`]) === undefined);
      return gone.get(p)!;
    };
    for (const f of list) {
      const changed: string[] = [], deleted: string[] = [];
      for (const p of f.paths) {
        // A folder is changed when anything under it is, and deleted when it is no longer there.
        const hits = [...touched].filter(([file]) => file === p || file.startsWith(p + '/'));
        if (!hits.length) continue;
        if (hits.every(([, how]) => how === 'deleted') && isGone(p)) deleted.push(p);
        else changed.push(p);
      }
      if (changed.length || deleted.length) out.set(f.id, { commit: commit.slice(0, 12), changed, deleted });
    }
  }
  return out;
}
