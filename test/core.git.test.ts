import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitInit, gitCommitAll, gitIntegrate, gitPull, gitPush, isGitRepo, GitError } from '../src/core/git.ts';
import { openStore } from '../src/core/store.ts';

// Keep the developer's own git config out of the tests (hooks, signing, identity).
const base = mkdtempSync(join(tmpdir(), 'vg-git-'));
const saved: Record<string, string | undefined> = {};
const env: Record<string, string> = {
  GIT_CONFIG_GLOBAL: join(base, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
};

before(() => {
  writeFileSync(env.GIT_CONFIG_GLOBAL!, '[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n');
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
});

after(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(base, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('init and commit the store, ignoring the index and locks', () => {
  const root = join(base, 'store');
  const store = openStore(root);
  store.addFinding('app', 'first finding', { type: 'decision' });
  store.search('finding');
  store.close();
  writeFileSync(join(root, 'app', 'FINDINGS.md.lock'), '');

  assert.equal(gitInit(root), true);
  assert.equal(gitInit(root), false);
  assert.ok(isGitRepo(root));
  assert.equal(gitCommitAll(root, 'add first finding'), true);
  assert.equal(gitCommitAll(root, 'nothing'), false);

  const tracked = git(root, 'ls-files').split('\n');
  assert.ok(tracked.includes('app/FINDINGS.md'));
  assert.ok(tracked.includes('.gitignore'));
  assert.ok(!tracked.some((f) => f.includes('.index.db') || f.endsWith('.lock')));
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'add first finding');
  assert.equal(git(root, 'log', '-1', '--format=%an'), 'Test User');
});

test('commit outside a repository throws', () => {
  const dir = mkdtempSync(join(base, 'plain-'));
  assert.throws(() => gitCommitAll(dir, 'x'), GitError);
});

test('pull and push without a remote are no-ops', () => {
  const root = mkdtempSync(join(base, 'solo-'));
  gitInit(root);
  assert.equal(gitPull(root), false);
  assert.equal(gitPush(root), false);
});

test('push to a bare remote, pull into a second clone', () => {
  const remote = join(base, 'remote.git');
  git(base, 'init', '--bare', '--quiet', remote);

  const a = join(base, 'a');
  const sa = openStore(a);
  sa.addFinding('app', 'shared between machines');
  gitInit(a);
  gitCommitAll(a, 'first');
  git(a, 'remote', 'add', 'origin', remote);
  assert.equal(gitPull(a), false, 'no upstream yet');
  assert.equal(gitPush(a), true);

  const b = join(base, 'b');
  git(base, 'clone', '--quiet', remote, b);
  assert.ok(existsSync(join(b, 'app', 'FINDINGS.md')));

  sa.addFinding('app', 'added later');
  gitCommitAll(a, 'second');
  assert.equal(gitPush(a), true);
  assert.equal(gitPull(b), true);
  assert.match(readFileSync(join(b, 'app', 'FINDINGS.md'), 'utf8'), /added later/);
  sa.close();
});

test('integrate reports divergence, unions task files, and refuses a remote with unrelated history', () => {
  const remote = join(base, 'tasks.git');
  git(base, 'init', '--bare', '--quiet', remote);
  const a = join(base, 'ta');
  const sa = openStore(a);
  sa.addTask('app', 'Shared task');
  gitInit(a);
  gitCommitAll(a, 'first');
  git(a, 'remote', 'add', 'origin', remote);
  gitPush(a);
  const b = join(base, 'tb');
  git(base, 'clone', '--quiet', remote, b);
  const sb = openStore(b);
  sa.addTask('app', 'Task from A');
  sb.addTask('app', 'Task from B');
  gitCommitAll(a, 'a');
  gitPush(a);
  gitCommitAll(b, 'b');
  assert.deepEqual(gitIntegrate(b, { dryRun: true }), { upstream: 'origin/main', ahead: 1, behind: 1, diverged: true, merge: 'none', unioned: [], conflicts: [] });
  const merged = gitIntegrate(b);
  assert.equal(merged.merge, 'merged');
  assert.deepEqual(merged.unioned, ['app/tasks.md']);
  assert.deepEqual(sb.getTasks('app').map((t) => t.text).sort(), ['Shared task', 'Task from A', 'Task from B']);
  assert.equal(gitIntegrate(b).merge, 'none', 'nothing more to bring in');

  const stranger = join(base, 'stranger');
  const ss = openStore(stranger);
  ss.addFinding('other', 'A different store');
  gitInit(stranger);
  gitCommitAll(stranger, 'unrelated');
  git(stranger, 'remote', 'add', 'origin', remote);
  assert.throws(() => gitIntegrate(stranger), (e: unknown) => e instanceof GitError && /no shared history/.test(e.message));
  for (const s of [sa, sb, ss]) s.close();
});

test('union preserves findings files larger than one MiB', () => {
  const source = mkdtempSync(join(base, 'large-'));
  gitInit(source);
  const tail = 'Shared release procedure for component.\n'.repeat(30000);
  writeFileSync(join(source, 'FINDINGS.md'), 'base\n' + tail);
  gitCommitAll(source, 'base');
  const local = join(base, 'large-local');
  git(base, 'clone', '-q', source, local);
  for (const [dir, line] of [[source, 'upstream'], [local, 'local']] as const) {
    writeFileSync(join(dir, 'FINDINGS.md'), line + '\n' + tail);
    gitCommitAll(dir, 'edit');
  }
  assert.equal(gitIntegrate(local).merge, 'merged');
  assert.ok(readFileSync(join(local, 'FINDINGS.md'), 'utf8') === 'local\nupstream\n' + tail);
});

test('sync preview leaves upstream configuration untouched', () => {
  const source = mkdtempSync(join(base, 'preview-'));
  gitInit(source);
  git(source, 'commit', '--allow-empty', '-qm', 'base');
  const local = join(base, 'preview-local');
  git(base, 'clone', '-q', source, local);
  git(local, 'branch', '--unset-upstream');
  const config = readFileSync(join(local, '.git/config'), 'utf8');
  assert.equal(gitIntegrate(local, { dryRun: true }).upstream, 'origin/main');
  assert.equal(readFileSync(join(local, '.git/config'), 'utf8'), config);
});

test('failed stage reads and suspicious union output restore the local checkout', { skip: process.platform === 'win32' && 'requires a POSIX executable shim' }, () => {
  const source = mkdtempSync(join(base, 'guard-'));
  gitInit(source);
  const content = 'shared release details\n'.repeat(50);
  writeFileSync(join(source, 'tasks.md'), 'base\n' + content);
  gitCommitAll(source, 'base');
  const local = join(base, 'guard-local');
  git(base, 'clone', '-q', source, local);
  for (const [dir, first] of [[source, 'remote'], [local, 'local']] as const) {
    writeFileSync(join(dir, 'tasks.md'), first + '\n' + content);
    gitCommitAll(dir, 'edit');
  }
  const head = git(local, 'rev-parse', 'HEAD');
  const bin = mkdtempSync(join(base, 'commands-'));
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = bin + ':' + originalPath;
    for (const fault of ['read', 'shrink']) {
      const action = fault === 'read' ? 'if [ "$1" = cat-file ]; then exit 1; fi'
        : 'if [ "$1" = merge-file ]; then echo shortened > "$3"; exit 0; fi';
      writeFileSync(join(bin, 'git'), '#!/bin/sh\n' + action + '\nexec "' + real + '" "$@"\n', { mode: 0o755 });
      if (fault === 'read') assert.throws(() => gitIntegrate(local), /could not read merge stage/);
      else assert.deepEqual(gitIntegrate(local).conflicts, ['tasks.md']);
      assert.equal(git(local, 'rev-parse', 'HEAD'), head);
      assert.equal(git(local, 'status', '--porcelain'), '');
      assert.equal(readFileSync(join(local, 'tasks.md'), 'utf8'), 'local\n' + content);
    }
  } finally { process.env.PATH = originalPath; }
});
