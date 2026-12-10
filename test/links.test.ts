// Findings linked to files and commits in a project's repository, and staleness from Git.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStore } from '../src/core/store.ts';
import { cleanPath } from '../src/core/links.ts';

const main = resolve(import.meta.dirname, '../src/cli/main.ts');
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'vg-links-')));
const stores: ReturnType<typeof openStore>[] = [];
after(() => {
  for (const store of stores) store.close();
  rmSync(work, { recursive: true, force: true });
});
mkdirSync(join(work, 'home'));
const gitEnv = {
  ...process.env, HOME: join(work, 'home'), USERPROFILE: join(work, 'home'), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 'tester@example.test', GIT_COMMITTER_NAME: 'Tester', GIT_COMMITTER_EMAIL: 'tester@example.test',
};
const git = (repo: string, ...args: string[]) => execFileSync('git', args, { cwd: repo, env: gitEnv, encoding: 'utf8' }).trim();

// A repository named after the project, with src/retry.ts, src/old.ts and docs/a.md.
function setup(name: string) {
  const base = join(work, name);
  const repo = join(base, 'billing');
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'src', 'retry.ts'), 'export const backoff = 3600;\n');
  writeFileSync(join(repo, 'src', 'old.ts'), 'export {};\n');
  writeFileSync(join(repo, 'docs', 'a.md'), '# a\n');
  git(repo, 'init', '-q');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'one');
  const root = join(base, 'store');
  const store = openStore(root);
  stores.push(store);
  store.addProject('billing');
  return { base, repo, root, store, first: git(repo, 'rev-parse', 'HEAD') };
}
const env = (root: string) => ({ ...gitEnv, VERDIGRIS_HOME: root, NODE_NO_WARNINGS: '1', NO_COLOR: '1' });
const vg = (root: string, args: string[], cwd: string, input = '') =>
  spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', main, ...args], { env: env(root), encoding: 'utf8', cwd, input });

test('paths are checked by their spelling', () => {
  assert.equal(cleanPath('./src//retry.ts'), 'src/retry.ts');
  assert.equal(cleanPath('src\\win\\path.ts'), 'src/win/path.ts');
  for (const bad of ['/etc/passwd', 'C:/Windows', 'c:x', '~/x', '../x', 'src/../../x', '.git/config', '.Git/config', '', '.', 'a\nb', 'x'.repeat(301)]) {
    assert.throws(() => cleanPath(bad), (e: any) => e.code === 'INVALID', JSON.stringify(bad));
  }
});

test('a linked path may not leave the repository through a directory symlink', t => {
  const { repo, store } = setup('symlink');
  try {
    symlinkSync(work, join(repo, 'out'), 'dir');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      t.skip('Windows did not grant directory symlink creation');
      return;
    }
    throw error;
  }
  store.setRepo('billing', repo);
  assert.throws(() => store.addFinding('billing', 'Through a link', { paths: ['out/home'] }), /leads out of the repository through a link/);
});

test('a linked finding goes stale when its files change or are deleted', () => {
  const { repo, root, store, first } = setup('core');
  writeFileSync(join(root, '.repos.json'), JSON.stringify({ billing: '.' }) + '\r\n');
  assert.equal(store.repoFor('billing'), undefined, 'local repository mappings require absolute paths');
  assert.throws(() => store.setRepo('billing', join(work)), /not in a Git repository/);
  assert.deepEqual(store.setRepo('billing', join(repo, 'src')), { project: 'billing', repo: 'billing' });
  assert.equal(store.repoFor('billing'), realpathSync.native(repo));

  const retry = store.addFinding('billing', 'Retries back off for an hour', { paths: ['src/retry.ts'] });
  assert.equal(retry.commit, first, 'linked at HEAD');
  const old = store.addFinding('billing', 'The old module is unused', { paths: ['src/old.ts'], commit: first.slice(0, 8) });
  assert.equal(old.commit, first, 'an abbreviated commit is stored in full');
  const docs = store.addFinding('billing', 'Docs live in one folder', { paths: ['docs'] });
  const unlinked = store.addFinding('billing', 'Nothing to do with files');
  assert.throws(() => store.addFinding('billing', 'Bad commit', { paths: ['src'], commit: 'deadbeef' }), /not in billing's repository/);
  assert.throws(() => store.addFinding('billing', 'Commit alone', { commit: first }), /needs paths/);
  assert.throws(() => store.addFinding('billing', 'Absolute', { paths: [join(repo, 'src')] }), /relative/);
  assert.deepEqual(store.staleness(store.getFindings('billing')), new Map(), 'nothing changed yet');

  appendFileSync(join(repo, 'src', 'retry.ts'), '// tuned\n');
  git(repo, 'rm', '-q', 'src/old.ts');
  writeFileSync(join(repo, 'docs', 'b.md'), '# b\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'two');
  const short = first.slice(0, 12);
  const stale = store.staleness(store.getFindings('billing'));
  assert.deepEqual(stale.get(retry.id), { commit: short, changed: ['src/retry.ts'], deleted: [] });
  assert.deepEqual(stale.get(old.id), { commit: short, changed: [], deleted: ['src/old.ts'] });
  assert.deepEqual(stale.get(docs.id), { commit: short, changed: ['docs'], deleted: [] });
  assert.equal(stale.has(unlinked.id), false);

  // Uncommitted edits do not count: staleness is measured to HEAD.
  appendFileSync(join(repo, 'docs', 'a.md'), 'draft\n');
  const hit = store.search('retries back off', { project: 'billing' })[0]!;
  assert.deepEqual(hit.paths, ['src/retry.ts']);
  assert.deepEqual(hit.stale?.changed, ['src/retry.ts']);
  assert.equal(store.search('retries back off', { project: 'billing', links: false })[0]!.stale, undefined);

  const queue = store.reviewQueue('billing');
  assert.deepEqual(queue.map((i) => [i.finding.id, i.reasons]), [[retry.id, ['stale']], [old.id, ['stale']], [docs.id, ['stale']]]);
  const approved = store.resolveReview('billing', retry.id, 'approve');
  assert.equal(approved.commit, git(repo, 'rev-parse', 'HEAD'), 'approving moves the link to HEAD');
  assert.equal(store.updateFinding('billing', docs.id, { commit: 'HEAD' }).commit, git(repo, 'rev-parse', 'HEAD'));
  assert.equal(store.updateFinding('billing', old.id, { paths: null }).paths, undefined);
  assert.deepEqual(store.reviewQueue('billing'), []);

  // The store's files never hold an absolute path; the local repos file does, and Git ignores it.
  const findings = readFileSync(join(root, 'billing', 'FINDINGS.md'), 'utf8');
  assert.ok(!findings.includes(work));
  assert.match(findings, /paths:src\/retry\.ts commit:[0-9a-f]{40}/);
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^\.repos\.json$/m);
  store.renameProject('billing', 'payments');
  assert.equal(store.repoFor('payments'), realpathSync.native(repo));
  assert.equal(store.repoFor('billing'), undefined);
});

test('without a known repository, paths are kept and never stale', () => {
  const { store, first } = setup('norepo');
  const f = store.addFinding('billing', 'Linked by hand', { paths: ['src/retry.ts'], commit: first.slice(0, 7) });
  assert.equal(f.commit, first.slice(0, 7));
  assert.deepEqual(store.staleness([f]), new Map());
  assert.throws(() => store.addFinding('billing', 'At head', { paths: ['src'], commit: 'HEAD' }), /no repository on this machine/);
  assert.throws(() => store.importProject({
    format: 'verdigris-project', version: 1, project: 'x', summary: '', tasks: [],
    findings: [{ id: 'f12345678', text: 'Bad', status: 'active', created: '2026-01-01', paths: ['../escape'] }],
  }), /finding 1: a path may not leave the repository/);
  const data = store.exportProject('billing');
  store.importProject(data, { as: 'copy' });
  assert.deepEqual(store.getFindings('copy')[0]!.paths, ['src/retry.ts']);
});

test('the CLI links paths relative to where it runs, and never prints a full path', () => {
  const { repo, root, store } = setup('cli');
  const set = vg(root, ['project', 'repo', 'billing', repo], work);
  assert.equal(set.status, 0, set.stderr);
  assert.ok(!set.stdout.includes(work));
  const shown = vg(root, ['project', 'repo', 'billing', '--json'], work);
  assert.deepEqual(JSON.parse(shown.stdout), { project: 'billing', repo: 'billing' });
  const add = vg(root, ['add-finding', 'billing', 'Backoff is an hour', '--path', 'retry.ts', '--json'], join(repo, 'src'));
  assert.equal(add.status, 0, add.stderr);
  const f = JSON.parse(add.stdout);
  assert.deepEqual(f.paths, ['src/retry.ts']);
  const outside = vg(root, ['add-finding', 'billing', 'Escape', '--path', join(work, 'home')], repo);
  assert.equal(outside.status, 4);
  assert.ok(!outside.stderr.includes(work));
  appendFileSync(join(repo, 'src', 'retry.ts'), '// tuned\n');
  git(repo, 'commit', '-qam', 'two');
  const search = vg(root, ['search', 'backoff hour'], work);
  assert.match(search.stdout, /may be out of date: linked files changed since [0-9a-f]{7}: src\/retry\.ts/);
  const review = vg(root, ['review', 'billing'], work);
  assert.match(review.stdout, /stale\n\s+linked files changed since/);
  const edit = vg(root, ['finding', 'edit', 'billing', f.id, '--commit', 'HEAD'], work);
  assert.equal(edit.status, 0, edit.stderr);
  assert.match(vg(root, ['review', 'billing'], work).stdout, /Nothing waiting/);
  assert.equal(vg(root, ['finding', 'edit', 'billing', f.id, '--unlink'], work).status, 0);
  assert.equal(store.getFinding('billing', f.id)!.paths, undefined);
  assert.equal(vg(root, ['project', 'repo', 'billing', '--clear'], work).status, 0);
  assert.equal(store.repoFor('billing'), undefined);
});

test('hooks learn the repository and flag stale findings', () => {
  const { repo, root, store } = setup('hook');
  const start = vg(root, ['hook', 'session-start'], work, JSON.stringify({ cwd: repo }));
  assert.equal(start.status, 0);
  assert.equal(store.repoFor('billing'), realpathSync.native(repo), 'learned from the session folder');
  // A folder below the top is not taken as the repository.
  store.setRepo('billing', null);
  vg(root, ['hook', 'session-start'], work, JSON.stringify({ cwd: join(repo, 'src') }));
  assert.equal(store.repoFor('billing'), undefined);
  store.setRepo('billing', repo);
  const f = store.addFinding('billing', 'Retry backoff is one hour', { paths: ['src/retry.ts'] });
  store.setPinned('billing', f.id, true);
  store.addFinding('billing', 'Old module is unused', { paths: ['src/old.ts'] });
  appendFileSync(join(repo, 'src', 'retry.ts'), '// tuned\n');
  git(repo, 'rm', '-q', 'src/old.ts');
  git(repo, 'commit', '-qam', 'two');
  const prompt = vg(root, ['hook', 'prompt'], work, JSON.stringify({ cwd: repo, prompt: 'what is the retry backoff' }));
  const context = JSON.parse(prompt.stdout).hookSpecificOutput.additionalContext;
  assert.match(context, /Retry backoff is one hour \[may be out of date; linked files changed since [0-9a-f]{7}: src\/retry\.ts\]/);
  const again = vg(root, ['hook', 'session-start'], work, JSON.stringify({ cwd: repo }));
  const ctx = JSON.parse(again.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /Retry backoff is one hour \[may be out of date/);
  assert.match(ctx, /1 other finding links files that have changed since it was recorded/);
  assert.ok(!ctx.includes(work));
});

test('MCP and the web API take paths and report staleness without full paths', async () => {
  const { repo, root, store } = setup('surfaces');
  store.setRepo('billing', repo);
  const client = new Client({ name: 'links-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--no-warnings', '--experimental-strip-types', main, 'mcp'], env: env(root) as Record<string, string> });
  let id = '';
  try {
    await client.connect(transport);
    const added = await client.callTool({ name: 'add_finding', arguments: { project: 'billing', text: 'Backoff is an hour', paths: ['src/retry.ts'] } });
    id = JSON.parse((added.content as { text: string }[])[0]!.text).id;
    const absolute = await client.callTool({ name: 'add_finding', arguments: { project: 'billing', text: 'Elsewhere', paths: [join(repo, 'src')] } });
    assert.equal(absolute.isError, true);
    assert.ok(!JSON.stringify(absolute.content).includes(work));
    appendFileSync(join(repo, 'src', 'retry.ts'), '// tuned\n');
    git(repo, 'commit', '-qam', 'two');
    const search = await client.callTool({ name: 'search_knowledge', arguments: { query: 'backoff hour' } });
    const hits = JSON.parse((search.content as { text: string }[])[0]!.text);
    assert.deepEqual(hits[0].stale.changed, ['src/retry.ts']);
    const review = await client.callTool({ name: 'review_queue', arguments: { project: 'billing' } });
    assert.match((review.content as { text: string }[])[0]!.text, /"stale"/);
    const checked = await client.callTool({ name: 'edit_finding', arguments: { project: 'billing', id, commit: 'HEAD' } });
    assert.equal(JSON.parse((checked.content as { text: string }[])[0]!.text).commit, git(repo, 'rev-parse', 'HEAD'));
  } finally { await client.close(); }

  appendFileSync(join(repo, 'src', 'retry.ts'), '// again\n');
  git(repo, 'commit', '-qam', 'three');
  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'web', '--no-open', '--json'], { env: env(root) });
  try {
    const line = await new Promise<string>((ok, fail) => {
      let out = '';
      child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) ok(out.split('\n')[0]!); });
      child.on('exit', () => fail(new Error('web exited')));
    });
    const u = new URL(JSON.parse(line).url);
    const headers = { 'Content-Type': 'application/json', 'X-Verdigris-Token': u.hash.replace('#t=', '') };
    const get = async (path: string) => (await fetch(new URL('/api/' + path, u), { headers })).json();
    const list = await get('findings?project=billing');
    assert.deepEqual(list[0].stale.changed, ['src/retry.ts']);
    const one = await get(`findings/billing/${id}`);
    assert.equal(one.stale.commit.length, 12);
    const projects = await get('projects');
    assert.equal(projects[0].repo, 'billing');
    assert.equal(projects[0].review, 1);
    assert.ok(!JSON.stringify(projects).includes(work));
    const post = await fetch(new URL('/api/findings', u), { method: 'POST', headers, body: JSON.stringify({ project: 'billing', text: 'Docs are markdown', paths: ['docs'] }) });
    assert.equal(post.status, 201);
    assert.equal((await post.json()).commit, git(repo, 'rev-parse', 'HEAD'));
    const bad = await fetch(new URL('/api/findings', u), { method: 'POST', headers, body: JSON.stringify({ project: 'billing', text: 'Up and out', paths: ['../x'] }) });
    assert.equal(bad.status, 400);
    const patch = await fetch(new URL(`/api/findings/billing/${id}`, u), { method: 'PATCH', headers, body: JSON.stringify({ commit: 'HEAD' }) });
    assert.equal(patch.status, 200);
    assert.equal((await get('findings?project=billing')).some((f: { stale?: unknown }) => f.stale), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
});

test('status, stats, MCP and the viewer count the same review queue', async () => {
  const { repo, root, store } = setup('counts');
  store.setRepo('billing', repo);
  const linked = store.addFinding('billing', 'Retries back off for an hour', { paths: ['src/retry.ts'] });
  const unsure = store.addFinding('billing', 'Settlement files may arrive on Sundays', { confidence: 0.2 });
  const left = store.addFinding('billing', 'Refunds post within a day', { confidence: 0.3 });
  const right = store.addFinding('billing', 'Refunds take three days to post');
  store.contradict('billing', left.id, right.id, 'The two disagree on timing');
  const gone = store.addFinding('billing', 'Invoices are numbered per year', { confidence: 0.1 });
  store.retract('billing', gone.id, 'Wrong');
  store.suggestFindings([{ text: 'Webhooks retry five times' }], { project: 'billing' });
  appendFileSync(join(repo, 'src', 'retry.ts'), '// tuned\n');
  git(repo, 'commit', '-qam', 'two');

  const queue = store.reviewQueue();
  assert.deepEqual(queue.map((i) => i.finding.id).filter((x) => [linked.id, unsure.id, left.id, right.id].includes(x)).sort(),
    [linked.id, unsure.id, left.id, right.id].sort());
  assert.equal(queue.length, 5, 'stale, low confidence, both sides of the conflict once each, and the suggestion');
  assert.equal(store.stats().findings.review, 5);

  const status = vg(root, ['status', '--json'], work);
  assert.equal(status.status, 0, status.stderr);
  const parsed = JSON.parse(status.stdout);
  assert.equal(parsed.review, 5);
  assert.equal(parsed.findings.review, 5);
  assert.match(vg(root, ['status'], work).stdout, /^5 waiting for review/m);
  assert.equal(JSON.parse(vg(root, ['stats'], work).stdout).findings.review, 5);
  assert.equal(JSON.parse(vg(root, ['review', '--json'], work).stdout).length, 5);

  const client = new Client({ name: 'counts-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--no-warnings', '--experimental-strip-types', main, 'mcp'], env: env(root) as Record<string, string> });
  try {
    await client.connect(transport);
    const stats = await client.callTool({ name: 'store_stats', arguments: {} });
    assert.equal(JSON.parse((stats.content as { text: string }[])[0]!.text).findings.review, 5);
  } finally { await client.close(); }

  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'web', '--no-open', '--json'], { env: env(root) });
  try {
    const line = await new Promise<string>((ok, fail) => {
      let out = '';
      child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) ok(out.split('\n')[0]!); });
      child.on('exit', () => fail(new Error('web exited')));
    });
    const u = new URL(JSON.parse(line).url);
    const headers = { 'X-Verdigris-Token': u.hash.replace('#t=', '') };
    const get = async (path: string) => (await fetch(new URL('/api/' + path, u), { headers })).json();
    assert.equal((await get('projects'))[0].review, 5);
    assert.equal((await get('stats')).findings.review, 5);
    assert.equal((await get('review')).length, 5);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
});
