// Thin wrappers over the git binary for syncing the store. No shell is involved;
// commits use whatever identity git is already configured with.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  if (!isGitRepo(root)) throw new GitError(['commit'], '', 'the store is not a Git repository yet; vg init creates one');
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

// Files that only ever gain lines in normal use: a conflict in one is settled by
// keeping the lines of both sides.
const UNION_FILES = /(^|\/)(FINDINGS|tasks)\.md$/;

export interface MergeReport {
  upstream: string;          // empty when there is nothing to pull from
  ahead: number;             // local commits the upstream lacks
  behind: number;            // upstream commits not here yet
  diverged: boolean;         // both of the above
  merge: 'none' | 'fast-forward' | 'merged';
  unioned: string[];         // store files whose conflicts kept both sides
  conflicts: string[];       // store files left as they were; the merge was undone
}

function firstRemote(root: string): string {
  return run(root, ['remote']).split('\n')[0]!.trim();
}

function currentBranch(root: string): string {
  const branch = run(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch === 'HEAD') throw new GitError(['rev-parse'], '', 'the store is not on a branch; check out a branch before syncing');
  return branch;
}

// Fetch, then bring the upstream in: a fast-forward when only it moved, a merge when
// both did. Conflicts in findings and task files keep both sides' lines; a conflict
// anywhere else undoes the merge and is reported, leaving local commits as they were.
// A dry run fetches and counts, and changes nothing else.
export function gitIntegrate(root: string, opts: { dryRun?: boolean } = {}): MergeReport {
  const report: MergeReport = { upstream: '', ahead: 0, behind: 0, diverged: false, merge: 'none', unioned: [], conflicts: [] };
  if (!gitHasRemote(root)) return report;
  const remote = firstRemote(root);
  const branch = currentBranch(root);
  run(root, ['fetch', '--quiet', remote]);
  let up = upstream(root);
  if (!up) {
    // A clone of an empty remote, or a remote added by hand: adopt the matching branch.
    try { run(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`]); } catch { return report; }
    run(root, ['branch', '--quiet', `--set-upstream-to=${remote}/${branch}`]);
    up = upstream(root);
  }
  report.upstream = up;
  const [ahead, behind] = run(root, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']).trim().split(/\s+/).map(Number);
  report.ahead = ahead ?? 0;
  report.behind = behind ?? 0;
  report.diverged = report.ahead > 0 && report.behind > 0;
  if (!report.behind || opts.dryRun) return report;
  if (!report.ahead) {
    run(root, ['merge', '--quiet', '--ff-only', '@{u}']);
    report.merge = 'fast-forward';
    return report;
  }
  try { run(root, ['merge-base', 'HEAD', '@{u}']); } catch {
    throw new GitError(['merge-base'], '', 'the remote holds a different store with no shared history; sync one store into a fresh clone instead');
  }
  try {
    run(root, ['merge', '--quiet', '--no-ff', '--no-edit', '--no-verify', '@{u}']);
    report.merge = 'merged';
    return report;
  } catch (e) {
    const conflicted = run(root, ['diff', '--name-only', '--diff-filter=U']).split('\n').map((l) => l.trim()).filter(Boolean);
    if (!conflicted.length) { tryAbort(root); throw e; }
    report.conflicts = conflicted.filter((f) => !UNION_FILES.test(f));
    if (report.conflicts.length) { tryAbort(root); return report; }
    for (const file of conflicted) {
      writeFileSync(join(root, file), unionMerge(root, file));
      run(root, ['add', '--', file]);
    }
    run(root, ['commit', '--quiet', '--no-edit', '--no-verify']);
    report.unioned = conflicted;
    report.merge = 'merged';
    return report;
  }
}

function tryAbort(root: string): void {
  try { run(root, ['merge', '--abort']); } catch { /* nothing to abort */ }
}

// Both sides of every conflicting hunk, ours first, from the three merge stages.
function unionMerge(root: string, file: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'vg-merge-'));
  try {
    const stage = (n: number) => {
      const path = join(dir, String(n));
      let text = '';
      try { text = run(root, ['show', `:${n}:${file}`]); } catch { /* added on both sides: no base */ }
      writeFileSync(path, text);
      return path;
    };
    const [base, ours, theirs] = [stage(1), stage(2), stage(3)];
    try {
      return execFileSync('git', ['merge-file', '-p', '--union', ours, base, theirs], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      // merge-file exits with the number of conflicts; with --union the output is still whole.
      const out = (err as { stdout?: string }).stdout;
      if (typeof out === 'string') return out;
      throw err;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Returns false when there is no remote or no upstream branch to pull from. Throws
// when the merge stopped on files that cannot be settled automatically.
export function gitPull(root: string): boolean {
  const r = gitIntegrate(root);
  if (r.conflicts.length) throw new GitError(['merge'], '', `sync stopped: ${r.conflicts.join(', ')} changed on both sides; the merge was undone`);
  return r.upstream !== '';
}

// Returns false when there is no remote to talk to.
export function gitPush(root: string): boolean {
  if (!gitHasRemote(root)) return false;
  const branch = currentBranch(root);
  if (upstream(root)) run(root, ['push', '--quiet']);
  else run(root, ['push', '--quiet', '--set-upstream', firstRemote(root), branch]);
  return true;
}

// Read-only summary for status output. Never throws.
export function gitState(root: string): { repo: boolean; clean: boolean; remote: boolean } {
  if (!isGitRepo(root)) return { repo: false, clean: true, remote: false };
  try {
    return { repo: true, clean: !run(root, ['status', '--porcelain']).trim(), remote: gitHasRemote(root) };
  } catch { return { repo: true, clean: false, remote: false }; }
}
