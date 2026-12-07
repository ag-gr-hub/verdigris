import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { colourEnabled, paint, banner, TONES } from '../src/cli/style.ts';

const tokens = JSON.parse(readFileSync(new URL('../assets/brand/tokens.json', import.meta.url), 'utf8'));
const tty = { isTTY: true } as NodeJS.WriteStream;
const pipe = { isTTY: false } as NodeJS.WriteStream;

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

test('terminal colours come from the brand tokens', () => {
  assert.equal(TONES.copper, tokens.ramp.burnished);
  assert.equal(TONES.verdigris, tokens.ramp.patina);
  assert.equal(TONES.muted, tokens.light.line);
  const mid = (a: string, b: string) => '#' + [1, 3, 5].map((i) =>
    Math.floor((parseInt(a.slice(i, i + 2), 16) + parseInt(b.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('').toUpperCase();
  assert.equal(TONES.danger, mid(tokens.light.danger, tokens.dark.danger));
  assert.equal(paint('x', 'copper', true), '\x1b[38;2;188;112;73mx\x1b[39m');
});

test('colour follows NO_COLOR, FORCE_COLOR, TERM and the stream', () => {
  withEnv({ NO_COLOR: undefined, FORCE_COLOR: undefined, TERM: 'xterm' }, () => {
    assert.equal(colourEnabled(tty), true);
    assert.equal(colourEnabled(pipe), false);
  });
  withEnv({ NO_COLOR: '1', FORCE_COLOR: '1' }, () => assert.equal(colourEnabled(tty), false));
  withEnv({ NO_COLOR: '', FORCE_COLOR: '1' }, () => assert.equal(colourEnabled(pipe), true));
  withEnv({ NO_COLOR: undefined, FORCE_COLOR: undefined, TERM: 'dumb' }, () => assert.equal(colourEnabled(tty), false));
  assert.equal(banner(false), 'verdigris');
  assert.equal(paint('plain', 'danger', false), 'plain');
  assert.match(banner(true), /\x1b\[38;2;188;112;73m/);
});
