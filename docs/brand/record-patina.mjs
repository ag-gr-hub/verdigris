// Records docs/screenshots/patina.gif: the graph view's replay, in which findings appear
// in copper and turn verdigris green as they age.
//
// Run from the repository root:
//
//   npm install --prefix "${TMPDIR:-/tmp}/verdigris-gif-tools" gifenc@1.0.3 pngjs@7.0.0
//   PLAYWRIGHT_MODULE_DIR=/path/to/node_modules node docs/brand/record-patina.mjs
//
// The encoder is gifenc (pure JavaScript, MIT) and frames are decoded with pngjs. Both
// live outside the repository, in VG_GIF_TOOLS (default: <tmpdir>/verdigris-gif-tools),
// so package.json does not change. Playwright with Chromium is found as the browser test
// finds it: installed in this checkout, or in the node_modules folder named by
// PLAYWRIGHT_MODULE_DIR.
//
// The script builds a demo store of invented records in a temporary folder, starts the
// viewer from the sources on a fixed port (VG_GIF_PORT, default 4791) and opens the graph
// at 900 by 640 in the light theme, tall enough to show the Age legend under the graph.
// For the recording only, it sets the page, rail and graph textures to none through CSS
// custom properties, so the background is flat paper; the product UI is unchanged. The
// page opens with ?still, which turns ambient motion off, so the replay's own easing and
// arrival pulses are all that moves, timed by Playwright's page clock.
// It moves the scrubber 40 days in, so a few copper findings are already on screen,
// presses play and steps the page clock until the scrubber reaches each frame's date.
// Frames follow a fixed schedule: about 3.6 days per frame, easing to about 2.5 near
// today so the last findings settle visibly. The final frame is held for 2 s. The GIF
// uses one shared palette and no dithering, and loops forever. Nothing touches
// ~/.verdigris.

import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = resolve(repo, 'docs/screenshots/patina.gif');
const tools = process.env.VG_GIF_TOOLS || join(tmpdir(), 'verdigris-gif-tools');
const port = Number(process.env.VG_GIF_PORT || 4791);
const FPS = 12.5;            // GIF delays are in hundredths of a second: 8 cs per frame
const FRAMES = 106;          // about 8.5 s of replay
const SAME = 30;              // summed RGB difference below which a pixel is left as it was
const START_DAY = 40;        // days after the first finding where the loop begins
const HOLD_MS = 2000;
const VIEW = { width: 900, height: 640 };
const TEXTURES = ['--noise', '--page-texture', '--rail-texture', '--empty-texture'];

// Day (counted from the first finding) shown in frame i of n, from START_DAY to `span`.
// Mostly even, decelerating gently towards today: speed runs from 1.3 to 0.7 of average.
function dayFor(i, n, span) {
  const u = i / (n - 1);
  return START_DAY + (span - START_DAY) * (0.7 * u + 0.3 * (1 - (1 - u) ** 2));
}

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

// ---------- demo store: invented records only ----------

const DAY = 86400000;
const iso = daysAgo => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
// [project, days ago, type, text]. About fourteen months, weighted towards older records
// so the end of the replay is mostly green, with a few fresh ones still copper.
const RECORDS = [
  ['billing', 425, 'decision', 'Invoices are numbered per legal entity, never globally.'],
  ['billing', 380, 'pitfall', 'Card retries on the same day count against the issuer limit.'],
  ['billing', 300, 'pattern', 'Every charge carries an idempotency key built from the order id.'],
  ['billing', 30, 'pitfall', 'Proration rounds per line item, so totals can drift by a cent.'],
  ['search', 410, 'decision', 'Full-text search over the notes beat a vector index on recall.'],
  ['search', 350, 'pattern', 'Rebuild the index from files; never treat it as the record.'],
  ['search', 210, 'pitfall', 'Stemming merges product codes that differ only in a suffix.'],
  ['search', 8, 'decision', 'Rank by how much of the query a result covers, then by text match.'],
  ['mobile', 400, 'decision', 'Offline edits queue locally and replay in order on reconnect.'],
  ['mobile', 330, 'pitfall', 'Background refresh is suspended in low power mode.'],
  ['mobile', 150, 'pattern', 'Screens read feature flags once and pass them down.'],
  ['mobile', 2, 'pattern', 'Release builds strip debug menus at compile time.'],
  ['sync', 390, 'pattern', 'Conflicting edits keep both lines and flag the record for review.'],
  ['sync', 270, 'decision', 'Merge instead of rebase so history shows when stores diverged.'],
  ['sync', 90, 'pitfall', 'Clock skew between devices reorders edits made a second apart.'],
  ['reports', 370, 'decision', 'Monthly reports are generated from a snapshot, not live tables.'],
  ['reports', 240, 'pattern', 'Charts label every series directly instead of using a legend.'],
  ['reports', 120, 'pitfall', 'Week numbers differ between locales; always show the date range.'],
  ['reports', 45, 'decision', 'Exports default to CSV with ISO dates.'],
  ['billing', 15, 'pattern', 'Refund reasons come from a fixed list so reports can group them.'],
];

function buildStore(root, home) {
  const vg = (...args) => execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(repo, 'src/cli/main.ts'), ...args],
    { env: { ...process.env, HOME: home, VERDIGRIS_HOME: root, NO_COLOR: '1' }, stdio: 'pipe' });
  const projects = [...new Set(RECORDS.map(r => r[0]))];
  for (const p of projects) vg('add-project', p);
  for (const p of projects) {
    const byDate = new Map();
    for (const [project, ago, type, text] of RECORDS.filter(r => r[0] === p).sort((a, b) => b[1] - a[1])) {
      const id = 'f' + createHash('sha256').update(project + text).digest('hex').slice(0, 8);
      const day = iso(ago);
      byDate.set(day, [...(byDate.get(day) ?? []), `- [${type}] ${text} <!-- id:${id} status:active -->`]);
    }
    const body = [...byDate].map(([day, lines]) => `## ${day}\n\n${lines.join('\n')}\n`).join('\n');
    writeFileSync(join(root, p, 'FINDINGS.md'), `# ${p} findings\n\n${body}`);
  }
  vg('reindex');
}

// ---------- viewer ----------

function startViewer(root, home) {
  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', join(repo, 'src/cli/main.ts'), 'web', '--port', String(port), '--no-open'],
    { env: { ...process.env, HOME: home, VERDIGRIS_HOME: root, NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((ok, fail) => {
    let text = '';
    const timer = setTimeout(() => fail(new Error('viewer did not start: ' + text)), 15000);
    const read = chunk => {
      text += chunk;
      const url = /http:\/\/127\.0\.0\.1:\d+\/#t=[\w-]+/.exec(text)?.[0];
      if (url) { clearTimeout(timer); ok({ url, stop: () => child.kill() }); }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', code => fail(new Error(`viewer exited with ${code}: ${text}`)));
  });
}

// ---------- recording ----------

async function record(url) {
  const browser = await playwright.chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: VIEW, colorScheme: 'light', reducedMotion: 'no-preference' });
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    await page.addInitScript(() => { try { localStorage.setItem('vg-theme', 'light'); } catch { /* storage blocked */ } });
    await page.goto(url.replace('/#', '/?still#'));   // no ambient drift: every run draws the same frames
    await page.locator('.nav-item[data-view="graph"]').click();
    await page.waitForTimeout(1500);
    // Flat paper for the recording: no noise, blooms or arcs behind the page, rail or graph.
    await page.evaluate(names => { for (const n of names) document.documentElement.style.setProperty(n, 'none'); }, TEXTURES);
    await page.locator('#fit').click();
    await page.mouse.move(VIEW.width - 20, VIEW.height - 10);   // no hover marks in the frame
    await page.waitForTimeout(800);
    // Installed, the page clock still runs with real time; paused, it moves only by runFor,
    // so every run takes the same steps and draws the same frames.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    const range = page.locator('#time-range');
    const span = Number(await range.getAttribute('max'));
    await range.evaluate((el, day) => { el.value = String(day); el.dispatchEvent(new Event('input')); }, START_DAY);
    await page.locator('#time-play').click();          // plays on from START_DAY
    await page.mouse.move(VIEW.width - 20, VIEW.height - 10);
    const frames = [];
    for (let i = 0; i < FRAMES; i++) {
      const target = Math.min(span, Math.floor(dayFor(i, FRAMES, span)));
      // The replay advances about a day per animation frame; run the clock until it gets there.
      for (let guard = 0; guard < 2000 && Number(await range.inputValue()) < target; guard++) await page.clock.runFor(16);
      frames.push(await page.screenshot({ type: 'png' }));
    }
    await page.clock.runFor(1000);
    frames.push(await page.screenshot({ type: 'png' }));   // the settled end, held below
    const label = await page.locator('#time-label').textContent();
    return { frames, errors, label };
  } finally { await browser.close(); }
}

function encode(pngs) {
  const images = pngs.map(buf => PNG.sync.read(buf));
  const { width, height } = images[0];
  // One palette for every frame keeps colours steady from frame to frame. It is built
  // from a spread of frames so both the copper start and the green end are covered.
  const sample = images.filter((_, i) => i % 8 === 0 || i === images.length - 1);
  const joined = new Uint8Array(sample.length * width * height * 4);
  sample.forEach((img, i) => joined.set(img.data, i * width * height * 4));
  const palette = quantize(joined, 255, { format: 'rgb565' });
  const transparent = palette.length;          // spare index for "same as before"
  palette.push([255, 0, 255]);
  const gif = GIFEncoder();
  const delay = Math.round(100 / FPS) * 10;    // gifenc takes milliseconds
  let previous;
  images.forEach((img, i) => {
    const index = applyPalette(img.data, palette, 'rgb565');
    const last = i === images.length - 1;
    let frame = index;
    if (previous) {
      // Pixels that look the same as what is already showing become transparent, so each
      // frame stores only what visibly moved. "The same" allows a step of a few levels, so
      // a glow drifting slowly towards green is not re-sent in full every frame; the
      // comparison is with what is on screen, so the error never builds up.
      frame = new Uint8Array(index);
      for (let p = 0; p < frame.length; p++) {
        if (index[p] === previous[p]) { frame[p] = transparent; continue; }
        const a = palette[index[p]], b = palette[previous[p]];
        if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= SAME && !last) frame[p] = transparent;
        else previous[p] = index[p];
      }
    } else previous = index;
    gif.writeFrame(frame, width, height, {
      palette, delay: last ? HOLD_MS : delay, repeat: 0,
      ...(i ? { transparent: true, transparentIndex: transparent, dispose: 1 } : {}),
    });
  });
  gif.finish();
  return { bytes: gif.bytes(), width, height, frames: images.length, duration: (images.length - 1) * delay + HOLD_MS };
}

const work = mkdtempSync(join(tmpdir(), 'verdigris-patina-'));
let viewer;
try {
  const root = join(work, 'store');
  const home = join(work, 'home');
  execFileSync('mkdir', ['-p', home]);
  buildStore(root, home);
  viewer = await startViewer(root, home);
  const { frames, errors, label } = await record(viewer.url);
  if (label !== 'Today') throw new Error('replay did not reach today; the scrubber shows ' + label);
  const gif = encode(frames);
  writeFileSync(out, gif.bytes);
  if (process.env.VG_GIF_FRAMES) {
    frames.forEach((f, i) => writeFileSync(join(process.env.VG_GIF_FRAMES, `frame-${String(i).padStart(3, '0')}.png`), f));
  }
  console.log(`Wrote ${out}: ${gif.width}x${gif.height}, ${gif.frames} frames, ${(gif.duration / 1000).toFixed(1)} s, ${(statSync(out).size / 1024).toFixed(0)} KB.`);
  if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exitCode = 1; }
} finally {
  viewer?.stop();
  rmSync(work, { recursive: true, force: true });
}
