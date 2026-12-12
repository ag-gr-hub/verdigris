// Checks that a tag may be published to npm, before anything is built or published.
//
//   node scripts/check-release.mjs --tag v0.2.0 [--ref <commit>] [--main origin/main]
//        [--notes-out notes.md] [--github-output "$GITHUB_OUTPUT"] [--registry <url>] [--repo <dir>]
//        [--require-ci [--ci-workflow ci.yml] [--ci-wait 1800] [--ci-missing warn]]
//
// It refuses unless:
// - the tag is v + the version in package.json, exactly (v1.2.3, or v1.2.3-rc.1 for a
//   prerelease); anything else that matched the workflow's v*.*.* pattern is refused;
// - CHANGELOG.md has a dated heading for the version ("## 1.2.3 - 2027-01-15") and an
//   Unreleased section above it;
// - the commit (the tag's, or --ref) is reachable from the main branch;
// - the version is not on npm yet (a 404 from npm view counts as free);
// - with --require-ci, the CI workflow (ci.yml) ran on a push to main for exactly this
//   commit and succeeded. A run still queued or in progress is waited for, up to
//   --ci-wait seconds (default 30 minutes); a failed, cancelled or missing run is refused.
//   --ci-missing warn reports a missing run without refusing, for dry runs of a branch.
//   It asks the GitHub API for GITHUB_REPOSITORY with GITHUB_TOKEN (actions: read).
//
// A prerelease is published under the dist-tag "next", anything else under "latest".
// With --notes-out it writes the changelog section for the GitHub release; with
// --github-output it appends version= and npm_tag= for later steps. It prints no
// environment and reads no secrets.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The changelog section for a version: its heading line up to the next "## " heading.
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex(l => new RegExp('^## ' + escape(version) + '(\\s|$)').test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return { heading: lines[start], body: lines.slice(start + 1, end).join('\n').trim() };
}

const validDate = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

// Pure check over gathered facts; returns { problems, version, npmTag, notes }.
// facts: { tag, version, changelog, reachable: boolean, published: boolean | null }
// published null means npm could not be asked, which is a problem too.
export function checkRelease({ tag, version, changelog, reachable, published }) {
  const problems = [];
  const parsed = SEMVER.exec(version || '');
  if (!parsed) problems.push(`package.json version "${version}" is not a plain semantic version.`);
  if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag || '')) problems.push(`Tag "${tag}" is not of the form v1.2.3 or v1.2.3-rc.1.`);
  else if (tag !== 'v' + version) problems.push(`Tag ${tag} does not match package.json version ${version}: expected v${version}.`);
  const prerelease = Boolean(parsed?.[4]);

  const lines = changelog.split(/\r?\n/);
  const unreleased = lines.findIndex(l => /^## Unreleased\s*$/.test(l));
  const section = changelogSection(changelog, version || '');
  const at = section ? lines.indexOf(section.heading) : -1;
  if (!section) problems.push(`CHANGELOG.md has no "## ${version} - YYYY-MM-DD" heading.`);
  else {
    const m = new RegExp('^## ' + escape(version) + ' - (\\S+)\\s*$').exec(section.heading);
    if (!m || !validDate(m[1])) problems.push(`CHANGELOG.md heading "${section.heading}" needs a date: "## ${version} - YYYY-MM-DD".`);
    if (!section.body) problems.push(`CHANGELOG.md section for ${version} is empty.`);
  }
  if (unreleased < 0) problems.push('CHANGELOG.md has no "## Unreleased" section.');
  else if (at >= 0 && unreleased > at) problems.push(`CHANGELOG.md's Unreleased section must come above ${version}.`);

  if (!reachable) problems.push('The release commit is not on main: tag a commit that has been pushed to main.');
  if (published === true) problems.push(`verdigris@${version} is already on npm. A published version cannot be replaced: release a new one.`);
  if (published === null) problems.push('Could not ask npm whether the version exists.');

  return { problems, version, npmTag: prerelease ? 'next' : 'latest', notes: section?.body ?? '' };
}

function arg(argv, name, fallback) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
}

const git = (repo, ...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function isReachable(repo, ref, main) {
  try {
    const commit = git(repo, 'rev-parse', '--verify', ref + '^{commit}');
    execFileSync('git', ['merge-base', '--is-ancestor', commit, main], { cwd: repo, stdio: 'ignore' });
    return true;
  } catch { return false; }
}

// true: that version exists; false: npm answered 404 for it; null: no clear answer.
function isPublished(name, version, registry) {
  const args = ['view', `${name}@${version}`, 'version', '--json'];
  if (registry) args.push('--registry', registry);
  const npm = process.env.npm_execpath;
  try {
    const out = npm && /\.c?js$/.test(npm)
      ? execFileSync(process.execPath, [npm, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    // npm view prints nothing, or an empty value, when the range matches no version.
    return out.trim() !== '' && out.trim() !== '""';
  } catch (error) {
    const text = String(error.stdout || '') + String(error.stderr || '');
    if (/E404|\b404\b/.test(text)) return false;
    return null;
  }
}

// Asks GitHub whether the CI workflow succeeded on a push to main for this commit.
// Returns { problem } or { warning } or { ok: message }. fetch, sleep and now are
// injectable for tests. A run not yet listed counts as pending for the first two
// minutes, since a tag pushed straight after main can beat CI to the queue.
export async function checkCi({ api, repository, token, sha, workflow = 'ci.yml', branch = 'main', waitMs = 30 * 60e3, pollMs = 30e3,
  missing = 'fail', fetch = globalThis.fetch, sleep = ms => new Promise(ok => setTimeout(ok, ms)), now = () => Date.now() }) {
  if (!repository || !token) return { problem: 'Cannot check CI: GITHUB_REPOSITORY and GITHUB_TOKEN are needed.' };
  const url = `${api.replace(/\/$/, '')}/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/runs?` +
    new URLSearchParams({ head_sha: sha, event: 'push', branch, per_page: '20' });
  const short = sha.slice(0, 7);
  const start = now();
  const grace = Math.min(waitMs, 120e3);
  for (;;) {
    let runs;
    try {
      const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' } });
      if (!res.ok) return { problem: `Cannot check CI: GitHub answered ${res.status} for the ${workflow} runs.` };
      runs = ((await res.json()).workflow_runs || []).filter(r => r.head_sha === sha);
    } catch (error) {
      return { problem: `Cannot check CI: ${error.message}.` };
    }
    // Newest first; a re-run of the same run counts as that run.
    runs.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || (b.run_attempt || 0) - (a.run_attempt || 0));
    const run = runs[0];
    const waited = now() - start;
    if (run && run.status === 'completed') {
      if (run.conclusion === 'success') return { ok: `CI (${workflow}) passed on main for ${short}: ${run.html_url}` };
      return { problem: `CI (${workflow}) on main for ${short} concluded "${run.conclusion}": ${run.html_url}. Fix main and tag a commit whose CI passed.` };
    }
    if (!run && (missing === 'warn' || waited >= grace)) {
      const text = `No CI (${workflow}) run on a push to main for ${short}. Push the commit to main and let CI finish before tagging it.`;
      return missing === 'warn' ? { warning: text } : { problem: text };
    }
    if (waited >= waitMs) return { problem: `CI (${workflow}) on main for ${short} has not finished after ${Math.round(waitMs / 60e3)} minutes${run ? ': ' + run.html_url : ''}.` };
    console.log(run ? `Waiting for CI (${workflow}) on ${short}: ${run.status}.` : `Waiting for CI (${workflow}) on ${short} to start.`);
    await sleep(Math.min(pollMs, Math.max(1000, waitMs - waited)));
  }
}

export async function main(argv = process.argv.slice(2)) {
  const repo = resolve(arg(argv, 'repo', fileURLToPath(new URL('..', import.meta.url))));
  const pkg = JSON.parse(readFileSync(resolve(repo, 'package.json'), 'utf8'));
  const tag = arg(argv, 'tag', '');
  const ref = arg(argv, 'ref', tag ? 'refs/tags/' + tag : 'HEAD');
  const changelog = readFileSync(resolve(repo, 'CHANGELOG.md'), 'utf8');
  const result = checkRelease({
    tag,
    version: pkg.version,
    changelog,
    reachable: isReachable(repo, ref, arg(argv, 'main', 'origin/main')),
    published: isPublished(pkg.name, pkg.version, arg(argv, 'registry', '')),
  });
  if (argv.includes('--require-ci')) {
    let sha = '';
    try { sha = git(repo, 'rev-parse', '--verify', ref + '^{commit}'); } catch { /* reported below */ }
    const ci = sha ? await checkCi({
      api: arg(argv, 'api-url', process.env.GITHUB_API_URL || 'https://api.github.com'),
      repository: arg(argv, 'repository', process.env.GITHUB_REPOSITORY || ''),
      token: process.env.GITHUB_TOKEN || '',
      sha,
      workflow: arg(argv, 'ci-workflow', 'ci.yml'),
      waitMs: Number(arg(argv, 'ci-wait', '1800')) * 1000,
      pollMs: Number(arg(argv, 'ci-poll', '30')) * 1000,
      missing: arg(argv, 'ci-missing', 'fail'),
    }) : { problem: `Cannot check CI: ${ref} is not a commit.` };
    if (ci.problem) result.problems.push(ci.problem);
    if (ci.warning) console.log('Warning: ' + ci.warning);
    if (ci.ok) console.log(ci.ok);
  }
  if (result.problems.length) {
    console.error(`Cannot release ${tag || '(no tag)'}:\n` + result.problems.map(p => '- ' + p).join('\n'));
    return 1;
  }
  const notesOut = arg(argv, 'notes-out', '');
  if (notesOut) writeFileSync(notesOut, result.notes + '\n');
  const out = arg(argv, 'github-output', '');
  if (out) appendFileSync(out, `version=${result.version}\nnpm_tag=${result.npmTag}\n`);
  console.log(`Release ${tag} checks out: ${pkg.name}@${result.version} is not on npm yet and will be published under "${result.npmTag}".`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(code => { process.exitCode = code; });
