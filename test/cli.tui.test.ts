import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/core/store.ts';
import { load, parseKeys, render, update, wrap, type Key, type Model } from '../src/cli/tui.ts';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function seeded() {
  const root = mkdtempSync(join(tmpdir(), 'vg-tui-'));
  let day = 0;
  const store = openStore(root, { now: () => new Date(Date.UTC(2026, 0, 1 + day)) });
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  store.addProject('billing');
  store.addProject('ingest');
  const cents = store.addFinding('billing', 'Store money as integer cents', { type: 'decision' });
  day = 3;
  const floats = store.addFinding('billing', 'Store money as floats');
  store.supersede('billing', floats.id, cents.id);
  store.addFinding('ingest', 'Commit offsets after the write succeeds', { type: 'pattern' });
  store.addTask('ingest', 'Alert on consumer lag');
  return { store, cents };
}

const press = (store: Parameters<typeof update>[0], m: Model, ...keys: Key[]) => keys.reduce((x, k) => update(store, x, k), m);
const chars = (s: string): Key[] => [...s].map((char) => ({ char }));

test('keys are parsed from raw terminal input', () => {
  assert.deepEqual(parseKeys('\x1b[A\x1b[Bj\r\t\x7f\x1b\x03/é'), ['up', 'down', { char: 'j' }, 'enter', 'tab', 'backspace', 'escape', 'quit', { char: '/' }, { char: 'é' }]);
  assert.deepEqual(parseKeys('\x1b[5~\x1b[6~\x1b[H\x1b[F\x1bOA\x1b[1;5C'), ['pageup', 'pagedown', 'home', 'end', 'up', 'escape']);
});

test('the dashboard lists active findings newest first across projects and narrows to one', () => {
  const { store } = seeded();
  let m = load(store);
  assert.deepEqual(m.projects, ['All projects', 'billing', 'ingest']);
  assert.deepEqual(m.rows.map((r) => r.text), ['Commit offsets after the write succeeds', 'Store money as integer cents']);
  assert.deepEqual(m.counts, { findings: 2, tasks: 1, review: 0 });
  m = press(store, m, 'tab', 'down');
  assert.equal(m.focus, 'projects');
  assert.deepEqual(m.rows.map((r) => r.text), ['Store money as integer cents']);
  assert.deepEqual(m.counts, { findings: 1, tasks: 0, review: 0 });
  m = press(store, m, 'end');
  assert.equal(m.projects[m.project], 'ingest');
  m = press(store, m, 'home', 'enter');
  assert.equal(m.focus, 'rows');
  assert.equal(m.project, 0);
});

test('search, open a finding with its history, and come back', () => {
  const { store, cents } = seeded();
  let m = load(store);
  m = press(store, m, { char: '/' }, ...chars('money'));
  assert.equal(m.typing, true);
  assert.match(render(m, 80, 12).at(-1)!, /Search: money/);
  m = press(store, m, 'enter');
  assert.equal(m.searched, true);
  assert.deepEqual(m.rows.map((r) => r.id), [cents.id], 'superseded findings stay out of search');
  m = press(store, m, 'enter');
  assert.equal(m.detail?.finding.id, cents.id);
  const screen = render(m, 80, 20).join('\n');
  assert.match(screen, /Store money as integer cents/);
  assert.match(screen, /History, oldest first/);
  assert.match(screen, /superseded: Store money as floats/);
  m = press(store, m, 'escape');
  assert.equal(m.detail, undefined);
  assert.equal(m.searched, true);
  m = press(store, m, 'escape');
  assert.equal(m.searched, false);
  assert.equal(m.rows.length, 2);
  m = press(store, m, { char: '/' }, ...chars('zzz'), 'enter');
  assert.match(render(m, 80, 12).join('\n'), /Nothing matches\./);
  assert.equal(press(store, m, { char: 'q' }).done, true);
  assert.equal(press(store, m, { char: '/' }, { char: 'q' }).done, false, 'q while typing is text');
});

test('rendering fits the terminal, plain without colour and marked with colour', () => {
  const { store } = seeded();
  const m = load(store);
  for (const [cols, rows] of [[80, 24], [40, 10], [200, 50]] as const) {
    const screen = render(m, cols, rows);
    assert.equal(screen.length, rows);
    for (const line of screen) assert.equal([...line].length, cols, JSON.stringify(line));
  }
  assert.ok(!render(m, 80, 24).join('').includes('\x1b'), 'no escapes without colour');
  assert.ok(render(m, 80, 24, true).join('').includes('\x1b[7m'), 'the selection is shown inverted');
  assert.deepEqual(wrap('one two three four', 9), ['one two', 'three', 'four']);
  assert.deepEqual(wrap('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
});

test('vg tui refuses to run without a terminal', async () => {
  const { spawnSync } = await import('node:child_process');
  const home = mkdtempSync(join(tmpdir(), 'vg-tui-cli-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(import.meta.dirname, '../src/cli/main.ts'), 'tui'], {
    env: { ...process.env, VERDIGRIS_HOME: home, USERPROFILE: home, NO_COLOR: '1' }, encoding: 'utf8', input: '',
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /needs an interactive terminal/);
});
