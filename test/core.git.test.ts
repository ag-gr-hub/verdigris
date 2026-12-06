import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitInit, gitCommitAll, gitPull, gitPush, isGitRepo, GitError } from '../src/core/git.ts';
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
