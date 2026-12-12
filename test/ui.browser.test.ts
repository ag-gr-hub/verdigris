// Drives the viewer in a real browser. Needs Playwright with Chromium: either installed
// here, or found through PLAYWRIGHT_MODULE_DIR (a node_modules folder). Skips otherwise.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

function loadPlaywright(): any {
  const places = [import.meta.dirname, process.env.PLAYWRIGHT_MODULE_DIR].filter(Boolean) as string[];
  for (const dir of places) {
    try { return createRequire(join(dir, 'x.js'))('playwright'); } catch { /* try the next one */ }
  }
  return null;
}

const playwright = loadPlaywright();
// VG_BROWSERS picks engines, for example chromium,firefox,webkit. Chromium by default.
const engines = (process.env.VG_BROWSERS ?? 'chromium').split(',').map(e => e.trim()).filter(Boolean);

let built: string | undefined;
function build(): string {
  if (built) return built;
  const cwd = resolve(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'verdigris-browser-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const out = join(dir, 'build');
  execFileSync(process.execPath, [join(cwd, 'node_modules/typescript/bin/tsc'), '--outDir', out], { cwd });
  cpSync(join(cwd, 'src/web/ui'), join(out, 'web/ui'), { recursive: true });
  cpSync(join(cwd, 'assets/brand/tokens.css'), join(out, 'web/ui/tokens.css'));
  return built = out;
}

for (const engine of engines) {
  const skip = !playwright ? 'Playwright is not installed' : !playwright[engine] ? `unknown browser ${engine}` : false;
  test(`viewer in ${engine}`, { skip, timeout: 180000 }, t => viewerSuite(t, engine));
}

async function viewerSuite(t: TestContext, engine: string) {
  const build_ = build();
  const dir = mkdtempSync(join(tmpdir(), 'verdigris-browser-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const root = join(dir, 'store');
  const { openStore } = await import(pathToFileURL(join(build_, 'core/store.js')).href);
  const seed = openStore(root);
  seed.addProject('billing', '# billing\n\nInvoices and payments.');
  seed.addProject('ingest');
  const cents = seed.addFinding('billing', 'Store money as integer cents.', { type: 'decision' });
  const floats = seed.addFinding('billing', 'Store money as floats.', { type: 'decision' });
  seed.supersede('billing', floats.id, cents.id);
  seed.addFinding('billing', 'Webhooks are retried for three days.', { type: 'pitfall' });
  seed.addFinding('billing', 'Refunds may need a second approver.', { type: 'context', confidence: 0.2 });
  seed.addFinding('ingest', 'Commit offsets after the write.', { type: 'pattern' });
  for (const text of ['First task', 'Second task', 'Third task']) seed.addTask('billing', text);
  seed.addProject('history');
  seed.close();
  // Dated findings, so the graph's replay has a history to move through.
  const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  writeFileSync(join(root, 'history', 'FINDINGS.md'), `# history findings\n\n## ${ago(120)}\n\n- [decision] Old history finding about retries. <!-- id:h0000001 status:active -->\n\n` +
    `## ${ago(10)}\n\n- [pitfall] Recent history finding about retries. <!-- id:h0000002 status:active -->\n`);
  const reindex = openStore(root);
  reindex.reindex();
  reindex.close();

  const { startWeb } = await import(pathToFileURL(join(build_, 'web/server.js')).href);
  const web = await startWeb({ root, open: false });
  const store = openStore(root);
  let browser: any;
  try { browser = await playwright[engine].launch(); }
  catch (error) { t.skip(`${engine} could not start: ${String((error as Error).message).split('\n')[0]}`); await web.close(); store.close(); return; }
  t.after(async () => { await browser.close(); await web.close(); store.close(); });

  const problems: string[] = [];
  const open = async (options: Record<string, unknown> = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options });
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => problems.push(e.message));
    page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()); });
    await page.goto(web.url);
    await page.waitForSelector('body.ready');
    return { ctx, page };
  };
  const { ctx, page } = await open();
  const view = async (name: string) => {
    await page.click(`.nav-item[data-view="${name}"]`);
    await page.waitForSelector(`#view-${name}:not([hidden])`);
  };
  const toast = async (text: RegExp) => page.locator('.toast', { hasText: text }).last().waitFor();

  await t.test('command palette opens with the keyboard and runs a command', async () => {
    await page.keyboard.press('Control+k');
    const input = page.locator('#palette-input');
    await input.waitFor();
    assert.equal(await input.getAttribute('role'), 'combobox');
    await input.fill('go to store');
    await page.waitForSelector('#palette-list [role="option"][aria-selected="true"]');
    assert.ok(await input.getAttribute('aria-activedescendant'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('#view-settings:not([hidden])');
    assert.equal(await page.locator('#palette').evaluate((d: HTMLDialogElement) => d.open), false);
  });

  await t.test('bulk pin with undo', async () => {
    await view('findings');
    // Loading placeholders are rows too; wait for the real ones.
    const rows = page.locator('#findings .row', { hasText: /Webhooks|Commit offsets/ });
    await rows.nth(1).waitFor();
    assert.equal(await rows.count(), 2);
    for (let i = 0; i < 2; i++) await rows.nth(i).locator('.row-pick').check();
    await page.waitForSelector('#bulk-bar:not([hidden])');
    assert.match(await page.locator('#bulk-count').textContent(), /2 findings/);
    await page.click('#bulk-pin');
    await toast(/[Pp]inned/);
    assert.equal(store.getFindings('billing').filter((f: any) => f.pinned).length, 1);
    assert.equal(store.getFindings('ingest').filter((f: any) => f.pinned).length, 1);
    await page.locator('.toast-action').last().click();
    await page.waitForFunction(() => !document.querySelector('#findings .badge.pinned'));
    assert.equal(store.getFindings('billing').filter((f: any) => f.pinned).length, 0);
  });

  await t.test('finding drawer shows the supersede chain', async () => {
    await page.locator('#findings .row-text', { hasText: 'integer cents' }).click();
    const drawer = page.locator('#drawer');
    await drawer.locator('.chain-item').first().waitFor();
    assert.equal(await drawer.locator('.chain-item').count(), 2);
    assert.match(await drawer.textContent(), /floats/);
    await page.keyboard.press('Escape');
    assert.equal(await drawer.evaluate((d: HTMLDialogElement) => d.open), false);
  });

  await t.test('review queue approves a low confidence finding', async () => {
    await view('review');
    const card = page.locator('.review-card', { hasText: 'second approver' });
    await card.getByRole('button', { name: /Approve/ }).click();
    await card.waitFor({ state: 'detached' });
    assert.equal(store.reviewQueue('billing').length, 0);
  });

  await t.test('review queue shows a suggestion and approving makes it searchable', async () => {
    const { suggested: [s] } = store.suggestFindings([{ text: 'Statements close on the 25th of each month.', type: 'context' }], { project: 'billing', source: 'session:s0000abcd' });
    assert.deepEqual(store.search('statements close', { project: 'billing' }), []);
    const card = page.locator('.review-card', { hasText: 'Statements close' });
    await card.waitFor();
    assert.match(await card.textContent(), /Suggested/);
    assert.match(await card.textContent(), /from session s0000abcd/);
    await card.getByRole('button', { name: /Approve/ }).click();
    await card.waitFor({ state: 'detached' });
    assert.equal(store.search('statements close', { project: 'billing' })[0]?.id, s.id);
  });

  await t.test('new finding that reads the same as one there offers to replace it', async () => {
    const old = store.getFindings('billing').find((f: any) => f.text.startsWith('Webhooks'));
    await view('findings');
    await page.click('#new-finding');
    const form = page.locator('#add-finding');
    await form.locator('[name="project"]').fill('billing');
    await form.locator('[name="text"]').fill('Webhooks get retried for three days');
    await page.click('#finding-submit');
    const note = page.locator('#new-similar');
    await note.waitFor();
    // The refusal is a 409, which Chromium also logs to the console; that one is expected.
    const expected = problems.findIndex(p => /status of 409/.test(p));
    if (expected >= 0) problems.splice(expected, 1);
    assert.match(await note.textContent(), new RegExp(old.id));
    assert.equal(store.getFindings('billing').filter((f: any) => f.text.startsWith('Webhooks')).length, 1);
    await note.getByRole('button', { name: 'Replace ' + old.id }).click();
    await toast(/superseded/);
    assert.equal(store.getFinding('billing', old.id).status, 'superseded');
    assert.equal(await page.locator('#finding-dialog').evaluate((d: HTMLDialogElement) => d.open), false);
  });

  await t.test('a finding whose linked files changed is flagged and can be marked checked', async () => {
    const repo = join(dir, 'billing-repo');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    mkdirSync(repo);
    writeFileSync(join(repo, 'rates.ts'), 'export const rate = 1;\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'one');
    store.setRepo('billing', repo);
    const f = store.addFinding('billing', 'Rates are read from rates.ts at start-up.', { paths: ['rates.ts'] });
    writeFileSync(join(repo, 'rates.ts'), 'export const rate = 2;\n');
    git('commit', '-qam', 'two');
    await view('findings');
    const row = page.locator('#findings .row', { hasText: 'Rates are read' });
    await row.locator('.badge.stale').waitFor();
    assert.match(await row.locator('.badge.stale').getAttribute('title'), /changed since [0-9a-f]{7}: rates\.ts/);
    await row.locator('.row-text').click();
    const drawer = page.locator('#drawer');
    await drawer.locator('.stale-note').waitFor();
    assert.match(await drawer.textContent(), /rates\.ts at [0-9a-f]{7}/);
    await drawer.getByRole('button', { name: 'Mark checked' }).click();
    await toast(/checked at the current commit/);
    assert.equal(store.getFinding('billing', f.id).commit, git('rev-parse', 'HEAD'));
    await drawer.locator('.stale-note').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
  });

  await t.test('task board reorders and completes from the keyboard', async () => {
    await view('tasks');
    const first = page.locator('.task-card', { hasText: 'First task' });
    await first.focus();
    await page.keyboard.press('Alt+ArrowDown');
    await page.waitForFunction(() => document.querySelector('.task-card .task-text')?.textContent === 'Second task');
    assert.deepEqual(store.getTasks('billing').map((x: any) => x.text), ['Second task', 'First task', 'Third task']);
    await page.locator('.task-card', { hasText: 'Third task' }).focus();
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForSelector('.task-card.done:has-text("Third task")');
    assert.equal(store.getTasks('billing').find((x: any) => x.text === 'Third task').done, true);
  });

  await t.test('project settings rename and delete need confirmation', async () => {
    await view('projects');
    await page.locator('.card', { hasText: 'ingest' }).locator('.card-settings').click();
    await page.fill('#ps-name', 'events');
    await page.click('#ps-rename-form button[type="submit"]');
    await page.waitForSelector('.card:has-text("events")');
    assert.ok(store.listProjects().includes('events'));
    await page.locator('.card', { hasText: 'events' }).locator('.card-settings').click();
    assert.equal(await page.locator('#ps-delete').isDisabled(), true);
    await page.fill('#ps-confirm', 'event');
    assert.equal(await page.locator('#ps-delete').isDisabled(), true);
    await page.fill('#ps-confirm', 'events');
    await page.click('#ps-delete');
    await page.waitForSelector('.card:has-text("events")', { state: 'detached' });
    assert.ok(!store.listProjects().includes('events'));
  });

  await t.test('settings save to the config file', async () => {
    await view('settings');
    const field = page.locator('#config-form input[name="retentionDays"]');
    const configCall = (method: string) => page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === '/api/config');
    // A live refresh from the previous test may still be landing; the form must keep what is typed.
    await field.fill('45');
    assert.equal(await field.inputValue(), '45');
    const saved = configCall('PATCH');
    await page.click('#config-form button[type="submit"]');
    assert.equal((await saved).status(), 200);
    await toast(/Settings saved/);
    assert.equal(await page.locator('#config-error').isHidden(), true);
    assert.equal(store.config().retentionDays, 45);
    // An edit in progress survives a change made elsewhere; reset brings the default back.
    await field.fill('60');
    // The stats are redrawn in the same pass as the form, so a new count means the live refresh ran.
    const count = () => page.evaluate(() => Number([...document.querySelectorAll('#store-stats .stat')]
      .find(s => s.querySelector('.stat-label')?.textContent === 'Findings')?.querySelector('.stat-value')?.textContent));
    const before = await count();
    store.addFinding('billing', 'Changed while the form was open.');
    await page.waitForFunction(n => Number([...document.querySelectorAll('#store-stats .stat')]
      .find(s => s.querySelector('.stat-label')?.textContent === 'Findings')?.querySelector('.stat-value')?.textContent) === n, before + 1);
    assert.equal(await field.inputValue(), '60');
    const reset = configCall('PATCH');
    await page.locator('.config-row', { hasText: 'retentionDays' }).getByRole('button', { name: /Reset retentionDays/ }).click();
    assert.equal((await reset).status(), 200);
    assert.equal(store.config().retentionDays, 30);
    await page.waitForFunction(() => (document.querySelector('#config-form input[name="retentionDays"]') as HTMLInputElement).value === '30');
    // A focused field is not replaced by a live refresh, even before anything is typed.
    await field.focus();
    const focused = await field.elementHandle();
    const now = await count();
    store.addFinding('billing', 'Changed while a field had focus.');
    await page.waitForFunction(n => Number([...document.querySelectorAll('#store-stats .stat')]
      .find(s => s.querySelector('.stat-label')?.textContent === 'Findings')?.querySelector('.stat-value')?.textContent) === n, now + 1);
    assert.equal(await focused!.evaluate(e => e.isConnected && e === document.activeElement), true);
    await page.keyboard.press('Tab');
  });

  await t.test('tidy up previews retention before applying it', async () => {
    await view('settings');
    await page.click('#prune');
    await page.waitForSelector('#prune-note:not([hidden])');
    const note = await page.locator('#prune-note').textContent();
    const label = await page.locator('#prune').textContent();
    if (note === 'Nothing to tidy.') return;
    assert.match(label!, /^Tidy \d+ items?\?$/);
    await page.click('#prune');
    await page.waitForSelector('#prune-note', { state: 'hidden' });
  });

  await t.test('theme choice persists and printing is light', async () => {
    await page.click('#theme-seg [data-value="dark"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.reload();
    await page.waitForSelector('body.ready');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.rail')!).display), 'none');
    await page.emulateMedia({ media: 'screen' });
  });

  await t.test('every control has an accessible name', async () => {
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, [role="combobox"]')]
      .filter(n => !(n as HTMLElement).closest('[hidden], template'))
      .filter(n => {
        const e = n as HTMLInputElement;
        if (e.type === 'hidden') return false;
        const label = e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.labels?.length || e.textContent?.trim() || e.title || e.placeholder;
        return !label;
      }).map(n => n.outerHTML.slice(0, 80)));
    assert.deepEqual(unnamed, []);
  });
  await ctx.close();

  await t.test('narrow screens do not scroll sideways', async () => {
    const small = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, reducedMotion: 'reduce' });
    for (const name of ['projects', 'findings', 'tasks', 'review', 'settings']) {
      await small.page.click(`.nav-item[data-view="${name}"]`);
      await small.page.waitForSelector(`#view-${name}:not([hidden])`);
      const width = await small.page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= 360, `${name} is ${width}px wide`);
    }
    await small.ctx.close();
  });

  await t.test('graph replay eases presence, and reduced motion steps', async () => {
    const graphPage = async (options: Record<string, unknown> = {}, path = '') => {
      const g = await open(options);
      if (path) { await g.page.goto(web.url.replace('/#', '/' + path + '#')); await g.page.waitForSelector('body.ready'); }
      await g.page.click('.nav-item[data-view="graph"]');
      await g.page.waitForSelector('#view-graph:not([hidden])');
      await g.page.waitForFunction(() => (document.getElementById('canvas') as any).vgGraph?.presenceOf('h0000002')?.p === 1);
      return g;
    };
    // Samples the recent finding's presence every frame for a while after a key on the slider.
    const trace = (page: any, key: string) => page.evaluate(async (k: string) => {
      const range = document.getElementById('time-range') as HTMLInputElement;
      range.focus();
      range.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      if (k === 'Home') range.value = '0'; else range.value = range.max;
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const g = (document.getElementById('canvas') as any).vgGraph;
      const seen: number[] = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 1200) { await new Promise(r => requestAnimationFrame(r)); seen.push(g.presenceOf('h0000002').p); }
      return { seen, end: g.presenceOf('h0000002'), text: range.getAttribute('aria-valuetext'), label: document.getElementById('time-label')!.textContent };
    }, key);

    const moving = await graphPage();
    let r = await trace(moving.page, 'Home');
    const between = r.seen.filter(p => p > .01 && p < .99);
    assert.ok(between.length >= 3, `fades out over several frames: ${r.seen.slice(0, 12).map(p => p.toFixed(2))}`);
    assert.ok(r.seen.every((p, i) => i === 0 || p <= r.seen[i - 1]! + 1e-9), 'never jumps back');
    assert.deepEqual([r.end.p, r.end.target, r.end.visible], [0, 0, false]);
    assert.match(r.text!, /\d{4}/, 'the slider still names the date');
    r = await trace(moving.page, 'End');
    assert.ok(r.seen.filter(p => p > .01 && p < .99).length >= 3, 'grows back in over several frames');
    assert.deepEqual([r.end.p, r.end.target, r.end.visible], [1, 1, true]);
    assert.equal(r.label, 'Today');
    // Ambient motion runs by default and the Store switch turns it off and back on.
    assert.equal(await moving.page.evaluate(() => (document.getElementById('canvas') as any).vgGraph.ambientActive()), true);
    await moving.page.click('.nav-item[data-view="settings"]');
    await moving.page.locator('label:has(#ambient-motion)').click();
    assert.equal(await moving.page.evaluate(() => localStorage.getItem('vg-motion')), 'off');
    assert.equal(await moving.page.evaluate(() => (document.getElementById('canvas') as any).vgGraph.ambientActive()), false);
    await moving.page.locator('label:has(#ambient-motion)').click();
    assert.equal(await moving.page.evaluate(() => localStorage.getItem('vg-motion')), null);
    await moving.ctx.close();

    const reduced = await graphPage({ reducedMotion: 'reduce' });
    r = await trace(reduced.page, 'Home');
    assert.equal(r.seen[0], 0, 'reduced motion: gone on the first frame');
    assert.ok(r.seen.every(p => p === 0));
    assert.equal(await reduced.page.evaluate(() => (document.getElementById('canvas') as any).vgGraph.ambientActive()), false);
    await reduced.ctx.close();

    const still = await graphPage({}, '?still');
    assert.equal(await still.page.evaluate(() => (document.getElementById('canvas') as any).vgGraph.ambientActive()), false, '?still holds the picture');
    await still.ctx.close();
  });

  assert.deepEqual(problems, []);
}
