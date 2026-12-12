import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { changelogSection, checkRelease } from '../scripts/check-release.mjs';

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

  known.add('1.2.0');
  r = await run('--tag', 'v1.2.0');
  assert.equal(r.code, 1); assert.match(r.out, /already on npm/);
});
