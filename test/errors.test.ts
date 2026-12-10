import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeError, EXIT } from '../src/cli/errors.ts';
import { GitError, gitCommitAll } from '../src/core/git.ts';
import { openStore } from '../src/core/store.ts';
import { handleApi } from '../src/web/api.ts';

// Errors name the field, ID or file involved, and never where anything lives.
const deep = mkdtempSync(join(tmpdir(), 'vg-errors-'));
const root = join(deep, 'some', 'nested', 'store');
mkdirSync(root, { recursive: true });
const store = openStore(root);
after(() => { store.close(); rmSync(deep, { recursive: true, force: true }); });

const message = (fn: () => unknown) => {
  try { fn(); } catch (e) { return describeError(e); }
  assert.fail('expected an error');
};
function clean(text: string) {
  assert.ok(!text.includes(deep), `holds a path: ${text}`);
  assert.ok(!/(^|[\s'"(])\/(tmp|home|Users|var)\//.test(text), `holds a path: ${text}`);
  return text;
}

test('store errors name the project, ID or setting that was wrong', () => {
  store.addProject('app');
  const cases: [() => unknown, RegExp, number][] = [
    [() => store.getFinding('app', 'f00000000') ?? store.setPinned('app', 'f00000000', true), /^Finding f00000000 not found in app\.$/, EXIT.notFound],
    [() => store.completeTask('nope', 't00000000'), /^Project not found: nope\.$/, EXIT.notFound],
    [() => store.addProject('../escape'), /^Invalid project name: "\.\.\/escape"\.$/, EXIT.invalid],
    [() => store.addFinding('app', 'x', { type: 'gossip' as never }), /^Unknown finding type: gossip\.$/, EXIT.invalid],
    [() => store.setConfig('retentionDays', 0), /^retentionDays must be a whole number from 1 to 3650\.$/, EXIT.invalid],
    [() => store.setConfig('colour', 1), /^Unknown config key: colour\./, EXIT.invalid],
    [() => store.restoreTrash('x12345678'), /^Nothing in the trash with id x12345678\.$/, EXIT.notFound],
    [() => store.importProject({ format: 'verdigris-project', version: 1, project: 'imp', findings: [{ id: 'nope' }], tasks: [] }), /^Finding 1: id must be f followed by 8 hex digits\.$/, EXIT.invalid],
    [() => store.importProject({ format: 'verdigris-project', version: 1, project: 'imp', findings: [], tasks: [{ id: 't00000000', text: 'x', created: 'soon' }] }), /^Task 1: created must be YYYY-MM-DD\.$/, EXIT.invalid],
  ];
  for (const [fn, pattern, status] of cases) {
    const e = message(fn);
    assert.match(clean(e.message), pattern);
    assert.equal(e.status, status, e.message);
  }
});

test('Git and file system failures say what failed without the paths Git and Node print', () => {
  const notRepo = message(() => gitCommitAll(root, 'x'));
  assert.equal(clean(notRepo.message), 'The store is not a Git repository yet; vg init creates one.');
  const push = describeError(new GitError(['push', '--quiet'], `To ${deep}/remote.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to '${deep}/remote.git'\nhint: Updates were rejected because the remote contains work that you do not have locally.\n`));
  assert.match(clean(push.message), /^Git push failed: Failed to push some refs to '\[path\]'\.$/);
  assert.equal(push.status, EXIT.failure);
  const fsError = (code: string, syscall: string) => Object.assign(new Error(`${code}: ${syscall} '${root}/app/FINDINGS.md'`), { code, syscall, path: `${root}/app/FINDINGS.md` });
  assert.equal(clean(describeError(fsError('ENOENT', 'open')).message), 'Could not open FINDINGS.md: it does not exist.');
  assert.equal(clean(describeError(fsError('EACCES', 'rename')).message), 'Permission denied: could not replace FINDINGS.md.');
  assert.equal(clean(describeError(fsError('ENOSPC', 'write')).message), 'The disk is full: could not write FINDINGS.md.');
  assert.equal(clean(describeError(fsError('ENOTDIR', 'mkdir')).message), 'Could not create FINDINGS.md (ENOTDIR).');
  assert.equal(clean(describeError(Object.assign(new Error('x'), { code: 'EBUSY' })).message), 'Operation failed (EBUSY).');
  assert.equal(clean(describeError(new Error(`boom at ${root}`)).message), 'Operation failed.');
});

test('web API errors name the field and the value that was refused', () => {
  const call = (method: string, path: string, query = '', body?: unknown) => handleApi(store as never, method, path, new URLSearchParams(query), body);
  const cases: [ReturnType<typeof call>, number, RegExp][] = [
    [call('GET', '/api/findings', 'type=gossip'), 400, /^type "gossip" is not a finding type: use decision, pitfall/],
    [call('GET', '/api/findings', 'status=maybe'), 400, /^status "maybe" is not a finding status: use active/],
    [call('GET', '/api/findings', 'limit=-3'), 400, /^limit must be a whole number from 1, not "-3"$/],
    [call('GET', '/api/findings', 'project=bad name'), 400, /^project name "bad name" is not valid/],
    [call('PATCH', '/api/config', '', {}), 400, /^nothing to change: send at least one config key$/],
    [call('GET', '/api/findings/ghost/f00000000'), 404, /^project not found: ghost$/],
    [call('GET', '/api/findings/app/f00000000'), 404, /^finding f00000000 not found in app$/],
  ];
  for (const [r, status, pattern] of cases) {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.match(clean((r.body as { error: string }).error), pattern);
  }
});
