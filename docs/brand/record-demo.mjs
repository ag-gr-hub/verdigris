// Records docs/screenshots/demo.gif: a finding recorded in one session and brought back by
// the hooks in a later one. It is a scripted replay, and says so in the frame.
//
// Run from the repository root:
//
//   npm install --prefix "${TMPDIR:-/tmp}/verdigris-gif-tools" gifenc@1.0.3 pngjs@7.0.0
//   PLAYWRIGHT_MODULE_DIR=/path/to/node_modules node docs/brand/record-demo.mjs
//
// The tools are found as docs/brand/record-patina.mjs finds them: gifenc and pngjs in
// VG_GIF_TOOLS (default: <tmpdir>/verdigris-gif-tools), Playwright with Chromium installed
// here or in the node_modules folder named by PLAYWRIGHT_MODULE_DIR.
//
// Every line of output in the recording is what the CLI printed when this script ran it,
// against a throwaway store in a temporary folder, with NO_COLOR set. The commands shown
// are the commands run; a hook's input is shown as the echo that pipes it in. Only the
// timing is staged: commands are typed out and the gap between the two sessions is a
// comment, since both sessions run a second apart. IDs and dates change from run to run.
// Text the hooks bring back that was recorded earlier is tinted copper in the frame; the
// characters are unchanged. The script fails if the hooks do not return the finding, or if
// the GIF is 1.5 MB or more. Nothing touches ~/.verdigris.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = resolve(repo, 'docs/screenshots/demo.gif');
const tools = process.env.VG_GIF_TOOLS || join(tmpdir(), 'verdigris-gif-tools');
const LIMIT = 1.5 * 1024 * 1024;
const COLS = 86;                 // terminal width in characters; longer lines wrap
const ROWS = 21;                 // visible lines; older ones scroll away
const TYPE_MS = 40;              // per frame while typing
const CHARS_PER_FRAME = 3;

function need(from, name, hint) {
  for (const dir of from.filter(Boolean)) {
    try { return createRequire(join(dir, 'x.js'))(name); } catch { /* next */ }
  }
  console.error(`Cannot load ${name}. ${hint}`);
  process.exit(2);
}
const playwright = need([repo, process.env.PLAYWRIGHT_MODULE_DIR], 'playwright', 'Install Playwright here or set PLAYWRIGHT_MODULE_DIR to a node_modules folder that has it.');
const install = `Run: npm install --prefix "${tools}" gifenc@1.0.3 pngjs@7.0.0`;
const { GIFEncoder, quantize, applyPalette } = need([tools, join(tools, 'node_modules')], 'gifenc', install);
const { PNG } = need([tools, join(tools, 'node_modules')], 'pngjs', install);
const tokens = JSON.parse(readFileSync(join(repo, 'assets/brand/tokens.json'), 'utf8'));

// ---------- the session, run for real ----------

const FINDING = 'Card retries on the same day count against the issuer limit';
const SUMMARY = 'Retry schedule settled: one retry, the next morning.';
const PROMPT = 'why do card retries keep failing at the issuer?';

function runSessions(work) {
  const home = join(work, 'home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, VERDIGRIS_HOME: join(work, 'store'), NO_COLOR: '1', NODE_NO_WARNINGS: '1' };
  delete env.FORCE_COLOR;
  const vg = (args, input) => execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(repo, 'src/cli/main.ts'), ...args],
    { env, cwd: work, encoding: 'utf8', input: input ?? '' }).replace(/\s+$/, '');
  // Each step is what is shown at the prompt and what it printed.
  const steps = [];
  const step = (shown, args, input) => { const output = vg(args, input); steps.push({ shown, output }); return output; };
  const note = text => steps.push({ note: text });

  note('# An agent works on billing and learns something');
  step('vg project add billing "Invoice reconciliation"', ['project', 'add', 'billing', 'Invoice reconciliation']);
  const started = step('vg session start billing', ['session', 'start', 'billing']);
  const id = /Started (s[0-9a-f]{8})/.exec(started)?.[1];
  if (!id) throw new Error('no session id in: ' + started);
  step(`vg add-finding billing "${FINDING}" --type pitfall`, ['add-finding', 'billing', FINDING, '--type', 'pitfall']);
  step(`vg session end ${id} "${SUMMARY}"`, ['session', 'end', id, SUMMARY]);
  note('# Later, a new session starts in ~/work/billing');
  const startInput = JSON.stringify({ cwd: '/home/me/work/billing', hook_event_name: 'SessionStart' });
  const atStart = step(`echo '${startInput}' | vg hook session-start`, ['hook', 'session-start'], startInput);
  const promptInput = JSON.stringify({ cwd: '/home/me/work/billing', prompt: PROMPT });
  const atPrompt = step(`echo '${promptInput}' | vg hook prompt`, ['hook', 'prompt'], promptInput);
  if (!atStart.includes(SUMMARY)) throw new Error('the session-start hook did not return the summary: ' + atStart);
  if (!atPrompt.includes(FINDING)) throw new Error('the prompt hook did not return the finding: ' + atPrompt);
  return steps;
}

// ---------- frames ----------

// A line is a list of [text, tone] runs. Tones: prompt, command, note, out, recalled.
function wrap(runs) {
  const lines = [[]];
  let width = 0;
  for (const [text, tone] of runs) {
    for (const ch of text) {
      if (width === COLS) { lines.push([]); width = 0; }
      const line = lines[lines.length - 1];
      const last = line[line.length - 1];
      if (last && last[1] === tone) last[0] += ch; else line.push([ch, tone]);
      width++;
    }
  }
  return lines;
}

// Output runs, with earlier text the hooks bring back marked as recalled.
function outputRuns(text) {
  const runs = [];
  const re = new RegExp(`(${[FINDING, SUMMARY].map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
  for (const [i, part] of text.split(re).entries()) if (part) runs.push([part, i % 2 ? 'recalled' : 'out']);
  return runs;
}

// The screen as a list of frames: { lines, delay }.
function schedule(steps) {
  const frames = [];
  const done = [];          // finished lines
  const show = (extra, delay) => frames.push({ lines: [...done, ...extra].slice(-ROWS), delay });
  show([[['$ ', 'prompt']]], 700);
  for (const s of steps) {
    if (s.note) {
      done.push(...wrap([[s.note, 'note']]));
      show([[['$ ', 'prompt']]], 1100);
      continue;
    }
    for (let n = CHARS_PER_FRAME; n < s.shown.length + CHARS_PER_FRAME; n += CHARS_PER_FRAME) {
      show(wrap([['$ ', 'prompt'], [s.shown.slice(0, n), 'command']]), TYPE_MS);
    }
    show(wrap([['$ ', 'prompt'], [s.shown, 'command']]), 350);
    done.push(...wrap([['$ ', 'prompt'], [s.shown, 'command']]));
    for (const line of s.output.split(/\r?\n/)) done.push(...wrap(outputRuns(line)));
    const recalled = /hook/.test(s.shown);
    show([[['$ ', 'prompt']]], recalled ? 2600 : 900);
  }
  frames[frames.length - 1].delay = 3500;
  return frames;
}

const PAGE = (d, l, ramp) => `<!doctype html><meta charset="utf-8"><style>
  html, body { margin: 0; background: ${l.paper}; }
  .window { width: ${COLS}ch; padding: 0 18px 16px; margin: 14px; background: ${d.paper}; border-radius: 8px; font: 14px/1.5 "DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace; color: ${d.ink}; box-shadow: 0 0 0 1px ${d.line}; }
  .bar { display: flex; justify-content: space-between; padding: 9px 0 8px; margin-bottom: 8px; border-bottom: 1px solid ${d.surface}; color: ${d.muted}; font-size: 12px; }
  .bar b { color: ${d.ink}; font-weight: 600; }
  pre { margin: 0; height: ${ROWS * 1.5}em; font: inherit; white-space: pre; overflow: hidden; }
  .prompt { color: ${d.accent}; } .command { color: ${d.ink}; } .note { color: ${d.muted}; font-style: italic; }
  .out { color: ${d.muted}; } .recalled { color: ${d.copper}; }
  .cursor { background: ${ramp.patina}; color: ${d.paper}; }
</style><div class="window"><div class="bar"><b>vg</b><span>Scripted replay of real vg output, from a throwaway store</span></div><pre id="screen"></pre></div>`;

async function record(frames) {
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 1 });
    await page.setContent(PAGE(tokens.dark, tokens.light, tokens.ramp));
    const box = await page.locator('.window').boundingBox();
    const clip = { x: Math.floor(box.x) - 14, y: Math.floor(box.y) - 14, width: Math.ceil(box.width) + 28, height: Math.ceil(box.height) + 28 };
    const shots = [];
    for (const f of frames) {
      await page.evaluate(lines => {
        const screen = document.getElementById('screen');
        screen.replaceChildren();
        lines.forEach((line, i) => {
          for (const [text, tone] of line) {
            const span = document.createElement('span');
            span.className = tone;
            span.textContent = text;
            screen.append(span);
          }
          if (i === lines.length - 1) {
            const cursor = document.createElement('span');
            cursor.className = 'cursor';
            cursor.textContent = ' ';
            screen.append(cursor);
          }
          if (i < lines.length - 1) screen.append('\n');
        });
      }, f.lines);
      shots.push(await page.screenshot({ type: 'png', clip }));
    }
    return shots;
  } finally { await browser.close(); }
}

function encode(pngs, frames) {
  const images = pngs.map(buf => PNG.sync.read(buf));
  const { width, height } = images[0];
  const sample = images.filter((_, i) => i % 6 === 0 || i === images.length - 1);
  const joined = new Uint8Array(sample.length * width * height * 4);
  sample.forEach((img, i) => joined.set(img.data, i * width * height * 4));
  const palette = quantize(joined, 63, { format: 'rgb565' });
  const transparent = palette.length;
  palette.push([255, 0, 255]);
  const gif = GIFEncoder();
  let previous;
  images.forEach((img, i) => {
    const index = applyPalette(img.data, palette, 'rgb565');
    let frame = index;
    if (previous) {
      frame = new Uint8Array(index);
      for (let p = 0; p < frame.length; p++) if (frame[p] === previous[p]) frame[p] = transparent;
    }
    gif.writeFrame(frame, width, height, {
      palette, delay: frames[i].delay, repeat: 0,
      ...(previous ? { transparent: true, transparentIndex: transparent, dispose: 1 } : {}),
    });
    previous = index;
  });
  gif.finish();
  return { bytes: gif.bytes(), width, height, duration: frames.reduce((n, f) => n + f.delay, 0) };
}

const work = mkdtempSync(join(tmpdir(), 'verdigris-demo-'));
try {
  const steps = runSessions(work);
  const frames = schedule(steps);
  const shots = await record(frames);
  const gif = encode(shots, frames);
  if (gif.bytes.length >= LIMIT) throw new Error(`demo.gif would be ${(gif.bytes.length / 1048576).toFixed(2)} MB; the limit is 1.5 MB`);
  writeFileSync(out, gif.bytes);
  if (process.env.VG_GIF_FRAMES) shots.forEach((f, i) => writeFileSync(join(process.env.VG_GIF_FRAMES, `frame-${String(i).padStart(3, '0')}.png`), f));
  console.log(`Wrote ${out}: ${gif.width}x${gif.height}, ${frames.length} frames, ${(gif.duration / 1000).toFixed(1)} s, ${(statSync(out).size / 1024).toFixed(0)} KB.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
