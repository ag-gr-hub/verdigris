import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { changelogSection, checkCi, checkRelease } from '../scripts/check-release.mjs';

const repo = resolve(import.meta.dirname, '..');
const script = join(repo, 'scripts/check-release.mjs');

const CHANGELOG = `# Changelog

## Unreleased

## 1.2.0 - 2027-01-15

### Added

- Something new.

## 1.1.0 - 2026-12-01

- Older.
`;
const facts = { tag: 'v1.2.0', version: '1.2.0', changelog: CHANGELOG, reachable: true, published: false };

test('a matching tag with a dated changelog section passes as latest', () => {
  const r = checkRelease(facts);
  assert.deepEqual(r.problems, []);
  assert.equal(r.npmTag, 'latest');
  assert.equal(r.notes, '### Added\n\n- Something new.');
});

test('the tag must be v plus the package version, and odd tags are refused', () => {
  assert.match(checkRelease({ ...facts, tag: 'v1.2.1' }).problems.join(), /does not match package.json version 1.2.0/);
  for (const tag of ['1.2.0', 'v1.2', 'v1.2.0.1', 'v1.2.0+build', 'release-1.2.0']) {
    assert.match(checkRelease({ ...facts, tag }).problems.join(), /not of the form/, tag);
  }
  // A prerelease tag is refused unless the version is that prerelease.
  assert.match(checkRelease({ ...facts, tag: 'v1.2.0-rc.1' }).problems.join(), /does not match/);
});

test('a prerelease version publishes under next', () => {
  const changelog = CHANGELOG.replace('## 1.2.0 - 2027-01-15', '## 1.2.0-rc.1 - 2027-01-15');
  const r = checkRelease({ ...facts, tag: 'v1.2.0-rc.1', version: '1.2.0-rc.1', changelog });
  assert.deepEqual(r.problems, []);
  assert.equal(r.npmTag, 'next');
});

test('the changelog needs a dated heading for the version and an Unreleased section above it', () => {
  assert.match(checkRelease({ ...facts, changelog: CHANGELOG.replace('## 1.2.0 - 2027-01-15', '## 1.2.1 - 2027-01-15') }).problems.join(), /no "## 1.2.0 - YYYY-MM-DD" heading/);
  assert.match(checkRelease({ ...facts, changelog: CHANGELOG.replace('## 1.2.0 - 2027-01-15', '## 1.2.0') }).problems.join(), /needs a date/);
  assert.match(checkRelease({ ...facts, changelog: CHANGELOG.replace('2027-01-15', '2027-02-30') }).problems.join(), /needs a date/);
  assert.match(checkRelease({ ...facts, changelog: CHANGELOG.replace('## Unreleased\n', '') }).problems.join(), /no "## Unreleased" section/);
  const below = CHANGELOG.replace('## Unreleased\n\n', '') + '\n## Unreleased\n';
  assert.match(checkRelease({ ...facts, changelog: below }).problems.join(), /must come above/);
  // 1.2.0 must not match 1.2.01 or 1.2.0-rc.1 headings.
  assert.equal(changelogSection('## 1.2.0-rc.1 - 2027-01-01\n\n- x\n', '1.2.0'), null);
});

test('the commit must be on main and the version not on npm', () => {
  assert.match(checkRelease({ ...facts, reachable: false }).problems.join(), /not on main/);
  assert.match(checkRelease({ ...facts, published: true }).problems.join(), /already on npm/);
  assert.match(checkRelease({ ...facts, published: null }).problems.join(), /Could not ask npm/);
});

// The CI gate, against a stubbed GitHub API and clock.
const SHA = 'a'.repeat(40);
function stubGitHub(sequence: unknown[][]) {
  const urls: string[] = [];
  let t = 0, i = 0;
  return {
    urls,
    opts: {
      api: 'https://api.example/', repository: 'owner/repo', token: 'secret-token', sha: SHA, pollMs: 30e3, waitMs: 10 * 60e3,
      now: () => t,
      sleep: async (ms: number) => { t += ms; },
      fetch: async (url: string, init: { headers: Record<string, string> }) => {
        urls.push(url);
        assert.equal(init.headers.authorization, 'Bearer secret-token');
        const runs = sequence[Math.min(i++, sequence.length - 1)];
        return { ok: true, status: 200, json: async () => ({ workflow_runs: runs }) };
      },
    },
  };
}
const run = (status: string, conclusion: string | null, extra = {}) => ({ head_sha: SHA, status, conclusion, html_url: 'https://ci/1', created_at: '2027-01-15T10:00:00Z', run_attempt: 1, ...extra });

test('CI gate: a successful run on main for the commit passes', async () => {
  const gh = stubGitHub([[run('completed', 'success')]]);
  const r = await checkCi(gh.opts);
  assert.match(r.ok, /passed on main/);
  const url = new URL(gh.urls[0]!);
  assert.equal(url.pathname, '/repos/owner/repo/actions/workflows/ci.yml/runs');
  assert.equal(url.searchParams.get('head_sha'), SHA);
  assert.equal(url.searchParams.get('event'), 'push');
  assert.equal(url.searchParams.get('branch'), 'main');
});

test('CI gate: waits for a run in progress, then takes its result', async () => {
  const gh = stubGitHub([[run('queued', null)], [run('in_progress', null)], [run('completed', 'success')]]);
  assert.ok((await checkCi(gh.opts)).ok);
  assert.equal(gh.urls.length, 3);
  const failing = stubGitHub([[run('in_progress', null)], [run('completed', 'failure')]]);
  assert.match((await checkCi(failing.opts)).problem, /concluded "failure"/);
});

test('CI gate: gives up after the wait, and refuses a missing run after a short grace', async () => {
  const slow = stubGitHub([[run('in_progress', null)]]);
  assert.match((await checkCi(slow.opts)).problem, /not finished after 10 minutes/);
  const missing = stubGitHub([[]]);
  assert.match((await checkCi(missing.opts)).problem, /No CI \(ci.yml\) run/);
  assert.ok(missing.urls.length <= 6, 'a missing run is not waited for the whole time');
  const dry = stubGitHub([[]]);
  const r = await checkCi({ ...dry.opts, missing: 'warn' });
  assert.match(r.warning, /No CI/);
  assert.equal(r.problem, undefined);
});

test('CI gate: the newest run counts, runs for other commits do not, and errors refuse', async () => {
  const gh = stubGitHub([[run('completed', 'failure', { created_at: '2027-01-15T09:00:00Z' }), run('completed', 'success', { created_at: '2027-01-15T11:00:00Z' }), run('completed', 'success', { head_sha: 'b'.repeat(40) })]]);
  assert.ok((await checkCi(gh.opts)).ok);
  const other = stubGitHub([[run('completed', 'success', { head_sha: 'b'.repeat(40) })]]);
  assert.match((await checkCi(other.opts)).problem, /No CI/);
  const denied = { ...stubGitHub([]).opts, fetch: async () => ({ ok: false, status: 403, json: async () => ({}) }) };
  assert.match((await checkCi(denied)).problem, /answered 403/);
  assert.match((await checkCi({ ...stubGitHub([]).opts, token: '' })).problem, /GITHUB_TOKEN/);
});

// End to end: a throwaway repository and a stub registry that knows one version.
test('the script checks a real repository against a registry', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'verdigris release '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const known = new Set(['1.1.0']);
  const server = createServer((req, res) => {
    if (decodeURIComponent(req.url || '').replace(/^\//, '') !== 'verdigris') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"Not found"}'); return; }
    const versions = Object.fromEntries([...known].map(v => [v, { name: 'verdigris', version: v, dist: { tarball: 'http://x/x.tgz', shasum: '0' } }]));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: 'verdigris', 'dist-tags': { latest: [...known].at(-1) }, versions, time: {} }));
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Test'); g('config', 'user.email', 'test@example.invalid'); g('config', 'commit.gpgsign', 'false'); g('config', 'tag.gpgsign', 'false');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'verdigris', version: '1.2.0' }));
  writeFileSync(join(dir, 'CHANGELOG.md'), CHANGELOG);
  g('add', '.'); g('commit', '-q', '-m', 'Release 1.2.0'); g('tag', 'v1.2.0');
  g('checkout', '-q', '-b', 'side'); writeFileSync(join(dir, 'x'), 'x'); g('add', 'x'); g('commit', '-q', '-m', 'side'); g('tag', 'v9.9.9'); g('checkout', '-q', 'main');

  const env = { ...process.env, npm_config_cache: join(dir, '.npm-cache'), npm_config_update_notifier: 'false', npm_config_prefer_online: 'true' };
  const run = (...args: string[]) => new Promise<{ code: number; out: string }>(ok => {
    execFile(process.execPath, [script, '--repo', dir, '--main', 'main', '--registry', registry, ...args], { env }, (error, stdout, stderr) =>
      ok({ code: error ? Number(error.code) || 1 : 0, out: stdout + stderr }));
  });

  const notes = join(dir, 'notes.md'), output = join(dir, 'gh-output');
  let r = await run('--tag', 'v1.2.0', '--notes-out', notes, '--github-output', output);
  assert.equal(r.code, 0, r.out);
  assert.match(readFileSync(output, 'utf8'), /version=1\.2\.0\nnpm_tag=latest/);
  assert.match(readFileSync(notes, 'utf8'), /Something new/);

  r = await run('--tag', 'v1.2.1');
  assert.equal(r.code, 1); assert.match(r.out, /does not match/);

  r = await run('--tag', 'v1.2.0', '--ref', 'side');
  assert.equal(r.code, 1); assert.match(r.out, /not on main/);

  // --require-ci asks the GitHub API for the tagged commit's CI run.
  const tagged = execFileSync('git', ['rev-parse', 'v1.2.0^{commit}'], { cwd: dir, encoding: 'utf8' }).trim();
  let conclusion = 'success';
  const github = createServer((req, res) => {
    const url = new URL(req.url || '', 'http://x');
    const ok = url.pathname === '/repos/owner/repo/actions/workflows/ci.yml/runs' && req.headers.authorization === 'Bearer stub-token';
    res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ workflow_runs: ok && url.searchParams.get('head_sha') === tagged && conclusion !== 'none' ? [{ head_sha: tagged, status: 'completed', conclusion, html_url: 'https://ci/run', created_at: '2027-01-15T10:00:00Z' }] : [] }));
  });
  await new Promise<void>(ok => github.listen(0, '127.0.0.1', ok));
  t.after(() => github.close());
  const ci = ['--require-ci', '--api-url', `http://127.0.0.1:${(github.address() as AddressInfo).port}`, '--repository', 'owner/repo', '--ci-wait', '0'];
  env.GITHUB_TOKEN = 'stub-token';
  r = await run('--tag', 'v1.2.0', ...ci);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /CI \(ci.yml\) passed/);
  assert.doesNotMatch(r.out, /stub-token/);
  conclusion = 'failure';
  r = await run('--tag', 'v1.2.0', ...ci);
  assert.equal(r.code, 1); assert.match(r.out, /concluded "failure"/);
  conclusion = 'none';   // no run listed: a dry run on a branch warns, a release refuses
  r = await run('--tag', 'v1.2.0', ...ci, '--ci-missing', 'warn');
  assert.equal(r.code, 0, r.out); assert.match(r.out, /Warning: No CI/);
  r = await run('--tag', 'v1.2.0', ...ci);
  assert.equal(r.code, 1); assert.match(r.out, /No CI \(ci.yml\) run/);

  known.add('1.2.0');
  r = await run('--tag', 'v1.2.0');
  assert.equal(r.code, 1); assert.match(r.out, /already on npm/);
});
