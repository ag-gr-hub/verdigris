// Takes the viewer screenshots in docs/screenshots: projects, findings, review, tasks,
// graph and the command palette.
//
// Run from the repository root:
//
//   PLAYWRIGHT_MODULE_DIR=/path/to/node_modules node docs/brand/record-screens.mjs
//
// Playwright with Chromium is found as the browser test finds it: installed in this
// checkout, or in the node_modules folder named by PLAYWRIGHT_MODULE_DIR.
//
// The script builds a demo store of invented records in a temporary folder with the CLI
// from the sources: five projects, findings spread over a few months, a pinned truth, a
// conflict, a low-confidence finding, suggestions from a session, a finding linked to a
// file that changed since, and tasks. It starts the viewer on a fixed port (VG_SHOT_PORT,
// default 4792) and takes each view at 1280 by 800 in the light theme, with the faint
// background noise switched off through the --noise custom property, as
// docs/contributing.md describes. Nothing touches ~/.verdigris. The script fails if the
// page logs an error.

import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const outDir = resolve(repo, 'docs/screenshots');
const port = Number(process.env.VG_SHOT_PORT || 4792);
const VIEW = { width: 1280, height: 800 };

function need(from, name, hint) {
  for (const dir of from.filter(Boolean)) {
    try { return createRequire(join(dir, 'x.js'))(name); } catch { /* next */ }
  }
  console.error(`Cannot load ${name}. ${hint}`);
  process.exit(2);
}
const playwright = need([repo, process.env.PLAYWRIGHT_MODULE_DIR], 'playwright', 'Install Playwright here or set PLAYWRIGHT_MODULE_DIR to a node_modules folder that has it.');

// ---------- demo store: invented records only ----------

const DAY = 86400000;
const iso = daysAgo => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
const SUMMARIES = {
  billing: 'Invoicing, card payments and reconciliation with the bank feed.',
  infra: 'Build pipeline, container images and the staging cluster.',
  ingest: 'Event intake: the queue, consumers and the dead-letter store.',
  research: 'Spikes and measurements that decide what gets built.',
  'web-app': 'The customer dashboard: a single-page app with offline support.',
};
// [project, days ago, type, text]
const RECORDS = [
  ['billing', 120, 'decision', 'Invoices are numbered per legal entity, never globally.'],
  ['billing', 64, 'pitfall', 'Card retries on the same day count against the issuer limit.'],
  ['billing', 40, 'pattern', 'Idempotency keys are the order id plus the attempt number.'],
  ['billing', 6, 'decision', 'VAT rates come from the tax service, not a table in this repository.'],
  ['billing', 2, 'bug', 'Refunds of discounted lines lost a cent to rounding; round per line.'],
  ['infra', 150, 'decision', 'Staging mirrors production sizes at a quarter of the replicas.'],
  ['infra', 90, 'workaround', 'Pin the base image digest; tags moved under us twice.'],
  ['infra', 33, 'pitfall', 'The build cache key ignores lockfile changes in nested packages.'],
  ['infra', 9, 'pattern', 'Every service exposes /healthz and /readyz with the same shape.'],
  ['ingest', 140, 'decision', 'At-least-once delivery; consumers deduplicate by event id.'],
  ['ingest', 75, 'pitfall', 'A slow consumer once held a lag of two days; alert at one hour.'],
  ['ingest', 20, 'pattern', 'Poison messages go to the dead-letter store after five attempts.'],
  ['ingest', 4, 'bug', 'Events with a trailing newline in the key were split across partitions.'],
  ['research', 160, 'context', 'Full-text search over the notes beat a vector index on recall.'],
  ['research', 100, 'decision', 'Prototype in the main repository behind a flag, not a fork.'],
  ['research', 12, 'pattern', 'Measure on a copy of last month\'s traffic, never synthetic load.'],
  ['web-app', 130, 'decision', 'Dates are stored in UTC and shown in the browser\'s zone.'],
  ['web-app', 80, 'pattern', 'Forms validate on blur, not on every key press.'],
  ['web-app', 25, 'pitfall', 'Safari drops IndexedDB writes made during page unload.'],
  ['web-app', 14, 'workaround', 'Disable the service worker in preview deployments; it cached the wrong build.'],
];
const TASKS = {
  billing: [['Move the retry schedule to the next business day', false], ['Reconcile the bank feed after settlement, not before', false], ['Drop the legacy invoice numbering table', true]],
  infra: [['Rotate the registry token', false], ['Split the build cache by workspace', false], ['Add readiness checks to the worker image', true]],
  ingest: [['Alert on consumer lag above one hour', false], ['Document the replay procedure', true]],
  research: [['Write up the search measurements', false]],
  'web-app': [['Offline banner for failed saves', false], ['Week start setting per locale', false], ['Upgrade the date picker', true]],
};

function buildStore(root, home, code) {
  const vg = (args, cwd) => execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(repo, 'src/cli/main.ts'), ...args, '--json'],
    { env: { ...process.env, HOME: home, VERDIGRIS_HOME: root, NO_COLOR: '1' }, cwd: cwd ?? home, encoding: 'utf8' });
  const git = (...args) => execFileSync('git', ['-C', code, ...args], { env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'pipe' });
  writeFileSync(join(home, '.gitconfig'), '[user]\n name = Demo\n email = demo@example.test\n');
  for (const [p, summary] of Object.entries(SUMMARIES)) vg(['project', 'add', p, summary]);
  // Dated findings are written as the findings file format, so their ages vary.
  for (const p of Object.keys(SUMMARIES)) {
    const byDate = new Map();
    for (const [project, ago, type, text] of RECORDS.filter(r => r[0] === p).sort((a, b) => b[1] - a[1])) {
      const id = 'f' + createHash('sha256').update(project + text).digest('hex').slice(0, 8);
      byDate.set(iso(ago), [...(byDate.get(iso(ago)) ?? []), `- [${type}] ${text} <!-- id:${id} status:active -->`]);
    }
    writeFileSync(join(root, p, 'FINDINGS.md'), `# ${p} findings\n\n` + [...byDate].map(([d, l]) => `## ${d}\n\n${l.join('\n')}\n`).join('\n'));
  }
  vg(['reindex']);
  const add = (p, text, ...extra) => JSON.parse(vg(['add-finding', p, text, ...extra], extra.includes('--path') ? code : undefined)).id;
  const idOf = text => 'f' + createHash('sha256').update(RECORDS.find(r => r[3] === text)[0] + text).digest('hex').slice(0, 8);

  vg(['finding', 'pin', 'billing', idOf('Invoices are numbered per legal entity, never globally.')]);
  const monday = add('web-app', 'Weeks start on Monday in every locale we support.', '--type', 'context');
  const sunday = add('web-app', 'Users write in to say the date picker starts weeks on Sunday.', '--type', 'context');
  vg(['contradict', 'web-app', monday, sunday, 'Support tickets say otherwise.']);
  add('infra', 'The staging cluster may share a node pool with the load tests.', '--type', 'context', '--confidence', '0.4');

  // A finding linked to a file, which then changes in a later commit.
  mkdirSync(join(code, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', code]);
  writeFileSync(join(code, 'src', 'sw.js'), 'self.addEventListener("fetch", () => {});\n');
  git('add', '.'); git('commit', '-qm', 'service worker');
  vg(['project', 'repo', 'web-app', code]);
  add('web-app', 'The service worker caches API responses for at most five minutes.', '--type', 'decision', '--path', 'src/sw.js', '--commit', 'HEAD');
  writeFileSync(join(code, 'src', 'sw.js'), 'self.addEventListener("fetch", (e) => e.respondWith(fetch(e.request)));\n');
  git('commit', '-qam', 'network first');

  const session = JSON.parse(vg(['session', 'start', 'billing'])).session.id;
  vg(['session', 'end', session, 'Retries now wait for the next business day; settlement runs before reconciliation.',
    '--suggest', 'The bank feed posts settlements a day late on public holidays.',
    '--suggest', 'Retry decline code 51 only after the customer updates the card.']);
  vg(['suggest', 'ingest', 'Consumers must commit offsets only after the dead-letter write succeeds.', '--type', 'pitfall']);

  for (const [p, tasks] of Object.entries(TASKS)) {
    for (const [text, done] of tasks) {
      const id = JSON.parse(vg(['tasks', 'add', p, text])).id;
      if (done) vg(['tasks', 'done', p, id]);
    }
  }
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

// ---------- screenshots ----------

async function shoot(url) {
  const browser = await playwright.chromium.launch();
  const errors = [];
  const written = [];
  try {
    const page = await browser.newPage({ viewport: VIEW, colorScheme: 'light', reducedMotion: 'reduce' });
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(() => { try { localStorage.setItem('vg-theme', 'light'); } catch { /* storage blocked */ } });
    await page.goto(url.replace('/#', '/?still#'));   // ambient motion off, so the graph is the same every run
    await page.evaluate(() => document.documentElement.style.setProperty('--noise', 'none'));
    const view = async name => {
      await page.locator(`.nav-item[data-view="${name}"]`).click();
      await page.waitForTimeout(600);
      await page.mouse.move(VIEW.width - 5, VIEW.height - 5);
    };
    const save = async name => {
      const file = join(outDir, name);
      writeFileSync(file, await page.screenshot({ type: 'png' }));
      written.push(file);
    };

    await view('projects');
    await save('projects.png');

    await view('findings');
    const picks = page.locator('.row-pick');
    for (const i of [0, 2, 3]) await picks.nth(i).check();
    await page.mouse.move(VIEW.width - 5, VIEW.height - 5);
    await save('findings.png');
    await page.keyboard.press('Escape');
    for (const i of [0, 2, 3]) await picks.nth(i).uncheck();

    await view('review');
    await save('review.png');

    await view('tasks');
    await page.locator('#tp').selectOption('billing');
    await page.waitForTimeout(400);
    await save('tasks.png');

    await view('graph');
    await page.waitForTimeout(1500);
    await page.locator('#fit').click();
    await page.waitForTimeout(800);
    await page.mouse.move(VIEW.width - 5, VIEW.height - 5);
    await save('graph.png');

    await view('findings');
    await page.keyboard.press('Control+k');
    await page.locator('#palette-input').fill('retry');
    await page.waitForTimeout(800);
    await save('palette.png');
    return { errors, written };
  } finally { await browser.close(); }
}

const work = mkdtempSync(join(tmpdir(), 'verdigris-screens-'));
let viewer;
try {
  const root = join(work, 'store');
  const home = join(work, 'home');
  mkdirSync(home, { recursive: true });
  buildStore(root, home, join(work, 'web-app'));
  viewer = await startViewer(root, home);
  const { errors, written } = await shoot(viewer.url);
  let total = 0;
  for (const f of written) total += statSync(f).size;
  console.log(`Wrote ${written.length} screenshots, ${(total / 1024).toFixed(0)} KB in total:\n` + written.map(f => '  ' + f.slice(repo.length)).join('\n'));
  if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exitCode = 1; }
} finally {
  viewer?.stop();
  rmSync(work, { recursive: true, force: true });
}
