// Thin wrappers over the git binary for syncing the store. No shell is involved;
// commits use whatever identity git is already configured with.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export class GitError extends Error {
  readonly args: string[];
  readonly stderr: string;
  constructor(args: string[], stderr: string, message?: string) {
    super(message ?? `git ${args.join(' ')} failed${stderr ? `: ${stderr.trim()}` : ''}`);
    this.name = 'GitError';
    this.args = args;
    this.stderr = stderr;
  }
}

function run(root: string, args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // Never stop for a credential prompt; fail instead.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string | Buffer };
    if (err.code === 'ENOENT') throw new GitError(args, '', 'git is not installed or not on PATH');
    throw new GitError(args, String(err.stderr ?? err.message));
  }
}

export function isGitRepo(root: string): boolean {
  return existsSync(join(root, '.git'));
}

// Returns true if a repository was created, false if one was already there.
export function gitInit(root: string): boolean {
  if (isGitRepo(root)) return false;
  run(root, ['init', '--quiet']);
  return true;
}

// Stages everything (the store's .gitignore keeps the index and locks out)
// and commits. Returns false when there was nothing to commit.
export function gitCommitAll(root: string, message: string): boolean {
  if (!isGitRepo(root)) throw new GitError(['commit'], '', `${root} is not a git repository`);
  run(root, ['add', '--all']);
  if (!run(root, ['status', '--porcelain']).trim()) return false;
  run(root, ['commit', '--quiet', '--no-verify', '-m', message]);
  return true;
}

export function gitHasRemote(root: string): boolean {
  return isGitRepo(root) && run(root, ['remote']).trim().length > 0;
}

function upstream(root: string): string {
  try { return run(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim(); } catch { return ''; }
}

// Returns false when there is no remote or no upstream branch to pull from.
export function gitPull(root: string): boolean {
  if (!gitHasRemote(root) || !upstream(root)) return false;
  run(root, ['pull', '--quiet', '--rebase', '--autostash']);
  return true;
}

// Returns false when there is no remote to talk to.
export function gitPush(root: string): boolean {
  if (!gitHasRemote(root)) return false;
  const branch = run(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (upstream(root)) run(root, ['push', '--quiet']);
  else run(root, ['push', '--quiet', '--set-upstream', run(root, ['remote']).split('\n')[0]!.trim(), branch]);
  return true;
}

// Read-only summary for status output. Never throws.
export function gitState(root: string): { repo: boolean; clean: boolean; remote: boolean } {
  if (!isGitRepo(root)) return { repo: false, clean: true, remote: false };
  try {
    return { repo: true, clean: !run(root, ['status', '--porcelain']).trim(), remote: gitHasRemote(root) };
  } catch { return { repo: true, clean: false, remote: false }; }
}
