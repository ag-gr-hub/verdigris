import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Two stores cloned from one bare remote, synced with the real CLI.
const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const work = mkdtempSync(join(tmpdir(), 'vg-sync-'));
after(() => rmSync(work, { recursive: true, force: true }));
const home = join(work, 'home');
mkdirSync(home);
writeFileSync(join(home, '.gitconfig'), '[user]\n name = Sync Tester\n email = sync@example.test\n[init]\n defaultBranch = main\n');
const baseEnv = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', NODE_NO_WARNINGS: '1', NO_COLOR: '1' };

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: baseEnv, encoding: 'utf8' }).trim();
function vg(store: string, ...args: string[]) {
  return spawnSync(process.execPath, ['--experimental-strip-types', main, ...args], { cwd: work, env: { ...baseEnv, VERDIGRIS_HOME: store }, encoding: 'utf8' });
}
function ok(store: string, ...args: string[]) {
  const r = vg(store, ...args);
  assert.equal(r.status, 0, `vg ${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout.trim();
}

function pair(name: string) {
  const remote = join(work, `${name}.git`);
  git(work, 'init', '--bare', '--quiet', remote);
  const a = join(work, `${name}-a`);
  ok(a, 'add-project', 'app', 'Shared project');
  const shared = JSON.parse(ok(a, 'add-finding', 'app', 'Shared from the start', '--json'));
  mkdirSync(a, { recursive: true });
  git(a, 'init', '--quiet');
  git(a, 'remote', 'add', 'origin', remote);
  assert.match(ok(a, 'sync'), /Pushed store changes/);
  const b = join(work, `${name}-b`);
  git(work, 'clone', '--quiet', remote, b);
  return { remote, a, b, shared: shared.id as string };
}

test('diverged clones merge, findings changed on both sides keep both lines, and the duplicate is reported', () => {
  const { a, b, shared } = pair('union');
  ok(a, 'add-finding', 'app', 'Added on machine A');
  ok(a, 'retract', 'app', shared, 'Wrong on A');
  ok(b, 'add-finding', 'app', 'Added on machine B');
  ok(b, 'finding', 'pin', 'app', shared);
  ok(a, 'sync');

  const headBefore = git(b, 'rev-parse', 'HEAD');
  const dry = vg(b, 'sync', '--dry-run');
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /have diverged: 1 local commit, 1 upstream commit/);
  assert.equal(git(b, 'rev-parse', 'HEAD'), headBefore, 'a dry run merges nothing');

  const out = ok(b, 'sync');
  assert.match(out, /Merged origin\/main after both changed: 1 local commit, 1 upstream commit\./);
  assert.match(out, /Both sides changed app\/FINDINGS\.md; kept the lines from each\./);
  assert.match(out, new RegExp(`${shared} now has two versions in app/FINDINGS\\.md`));
  assert.match(out, /Pushed store changes/);
  const texts = JSON.parse(ok(b, 'findings', 'app', '--json')).map((f: { text: string }) => f.text);
  assert.ok(texts.includes('Added on machine A') && texts.includes('Added on machine B'));
  assert.equal(vg(b, 'doctor').status, 1, 'doctor flags the duplicate ID');

  const fast = ok(a, 'sync');
  assert.match(fast, /Fast-forwarded 2 upstream commits from origin\/main\./);
  assert.match(readFileSync(join(a, 'app', 'FINDINGS.md'), 'utf8'), /Added on machine B/);
});

test('a conflict outside findings and tasks stops before pushing, undoes the merge and keeps local commits', () => {
  const { remote, a, b } = pair('stop');
  ok(a, 'project', 'summary', 'app', 'Summary written on A');
  ok(a, 'sync');
  const remoteHead = git(remote, 'rev-parse', 'main');
  ok(b, 'project', 'summary', 'app', 'Summary written on B');
  const r = vg(b, 'sync', '--json');
  assert.equal(r.status, 5);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.merge.conflicts, ['app/summary.md']);
  assert.equal(report.pushed, false);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteHead, 'nothing was pushed');
  assert.ok(!existsSync(join(b, '.git', 'MERGE_HEAD')), 'no merge left half done');
  assert.equal(git(b, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(b, 'app', 'summary.md'), 'utf8').trim(), 'Summary written on B');
  const text = vg(b, 'sync');
  assert.equal(text.status, 5);
  assert.match(text.stdout, /Stopped before pushing: app\/summary\.md changed on both sides/);
  assert.ok(!text.stdout.includes(work), 'no absolute paths');
});
