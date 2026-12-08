import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { openStore } from '../src/core/store.ts';

test('prompt hook precision', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'verdigris-hook-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = resolve(import.meta.dirname, '..');
  const build = join(dir, 'build');
  execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '--outDir', build], { cwd: repo });
  const root = join(dir, 'memory');
  function promptContext(project: string, prompt: string): string {
    const output = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(build, 'cli/main.js'), 'hook', 'prompt'], {
      input: JSON.stringify({ prompt, cwd: join(dir, project) }), encoding: 'utf8',
      env: { ...process.env, HOME: dir, USERPROFILE: dir, VERDIGRIS_HOME: root },
    });
    return output && JSON.parse(output).hookSpecificOutput.additionalContext;
  }

  const store = openStore(root);
  const findings = [
    'Run migrations before seeding the database; the staging database lives in vault.',
    'Chose sqlite FTS5 over a vector database for search ranking.',
    'The deploy script fails when the build cache is stale, clear it first.',
    'Retry the payment webhook with exponential backoff.',
    'Always pin the node version in the dockerfile.',
  ];
  for (const text of findings) store.addFinding('demo', text);
  store.close();

  const prompts: [string, number | null][] = [
    ['how do I migrate the database', 0],
    ['write me a poem about the database of dreams', null],
    ['what is the weather like today', null],
    ['tell me a joke', null],
    ['please deploy the build', 2],
    ['fix the failing test in the payment webhook', 3],
  ];
  for (const [prompt, index] of prompts) {
    const context = promptContext('demo', prompt);
    assert.equal(context, index === null ? '' : 'demo: ' + findings[index], prompt);
  }

  await t.test('returns all three Redis findings dated 2026-10-01', () => {
    const dated = openStore(root, { now: () => new Date(2026, 9, 1, 12) });
    const notes = ['Monitor Redis memory usage.', 'Check Redis eviction policy.', 'Track Redis replica lag.'];
    for (const note of notes) assert.equal(dated.addFinding('cache', note).created, '2026-10-01');
    dated.close();
    const lines = promptContext('cache', 'redis').split('\n');
    assert.deepEqual(lines.sort(), notes.map(note => 'cache: ' + note).sort());
  });
});

test('hooks reply in the event name the host sent', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'verdigris-hook-name-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'memory');
  const store = openStore(root);
  store.addFinding('billing', 'The settlement batch runs nightly at two.');
  store.addFinding('other', 'The settlement batch must stay private.');
  store.close();
  const main = resolve(import.meta.dirname, '../src/cli/main.ts');
  const ask = (event?: string, cwd = join(dir, 'billing')) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', main, 'hook', 'prompt'], {
    input: JSON.stringify({ cwd, prompt: 'when does the settlement batch run', ...(event === undefined ? {} : { hook_event_name: event }) }),
    encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir, VERDIGRIS_HOME: root },
  })).hookSpecificOutput;
  assert.equal(ask('BeforeAgent').hookEventName, 'BeforeAgent');
  assert.match(ask('BeforeAgent').additionalContext, /settlement batch/);
  assert.doesNotMatch(ask(undefined, String.raw`C:\work space\billing`).additionalContext, /other:/);
  assert.equal(ask().hookEventName, 'UserPromptSubmit');
  assert.equal(ask('not a name!').hookEventName, 'UserPromptSubmit');
});
