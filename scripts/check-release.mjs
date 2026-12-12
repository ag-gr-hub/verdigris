// Checks that a tag may be published to npm, before anything is built or published.
//
//   node scripts/check-release.mjs --tag v0.2.0 [--ref <commit>] [--main origin/main]
//        [--notes-out notes.md] [--github-output "$GITHUB_OUTPUT"] [--registry <url>] [--repo <dir>]
//
// It refuses unless:
// - the tag is v + the version in package.json, exactly (v1.2.3, or v1.2.3-rc.1 for a
//   prerelease); anything else that matched the workflow's v*.*.* pattern is refused;
// - CHANGELOG.md has a dated heading for the version ("## 1.2.3 - 2027-01-15") and an
//   Unreleased section above it;
// - the commit (the tag's, or --ref) is reachable from the main branch;
// - the version is not on npm yet (a 404 from npm view counts as free).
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

export function main(argv = process.argv.slice(2)) {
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
