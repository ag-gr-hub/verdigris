// The documentation site: it builds, every link and anchor resolves, every page keeps to
// the content security policy, every Markdown page is in the navigation, and the text
// passes the repeated-word check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
// @ts-ignore: plain JavaScript modules without type declarations
import { build, NAV, outPath } from '../scripts/build-site.mjs';
// @ts-ignore
import { checkSite } from '../scripts/site/check.mjs';
// @ts-ignore
import { lintDocs, lintText } from '../scripts/site/lint.mjs';
// @ts-ignore
import { renderMarkdown } from '../scripts/site/markdown.mjs';

const root = join(import.meta.dirname, '..');
const out = mkdtempSync(join(tmpdir(), 'verdigris-site-'));
const { pages } = build({ out });
const html = (p: string) => readFileSync(join(out, p, 'index.html'), 'utf8');

test.after(() => rmSync(out, { recursive: true, force: true }));

test('the site builds with every link, anchor and page check passing', () => {
  assert.deepEqual(checkSite(out, { base: '/verdigris/', root }), []);
  assert.ok(existsSync(join(out, '404.html')) && existsSync(join(out, '.nojekyll')) && existsSync(join(out, 'sitemap.xml')));
});

test('every Markdown page in docs is in the navigation', () => {
  const walk = (d: string): string[] => readdirSync(join(root, d), { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.md') ? [join(d, e.name)] : []);
  const listed = new Set(NAV.flatMap(([, items]: [string, string[][]]) => items.map(([src]) => src)));
  const missing = walk('docs').map(f => relative(root, join(root, f)).replaceAll('\\', '/')).filter(f => !listed.has(f));
  assert.deepEqual(missing, []);
});

test('pages load nothing from other sites and use no inline code', () => {
  for (const p of pages) {
    const page = html(p.out);
    // The canonical link names the published address; nothing the page loads may.
    assert.doesNotMatch(page.replace(/<link rel="canonical"[^>]*>/, ''), /<(?:script|link|img|source)\b[^>]*\s(?:src|href|srcset)="(?:https?:)?\/\//, p.src);
    assert.doesNotMatch(page, /<script>(?!<\/script>)/, p.src);
    assert.match(page, /default-src 'none'; script-src 'self'; style-src 'self'/, p.src);
  }
});

test('pages have a title, landmarks, a skip link, a table of contents and an edit link', () => {
  const page = html('guides/sync/');
  assert.match(page, /<title>Sync across machines and with a team · Verdigris<\/title>/);
  assert.match(page, /<nav class="side" id="_side" aria-label="Documentation">/);
  assert.match(page, /<a href="\.\/" aria-current="page">Sync and teams<\/a>/);
  assert.match(page, /<nav id="_toc"[^>]*>.*href="#when-both-sides-changed"/s);
  assert.match(page, /rel="prev"><span>Previous<\/span>Working with an agent/);
  assert.match(page, /href="https:\/\/github\.com\/ag-gr-hub\/verdigris\/edit\/main\/docs\/guides\/sync\.md">Edit this page on GitHub/);
  assert.match(html('agents/claude/'), /generated from the code by/);
  assert.match(html(''), /<meta property="og:image" content="https:\/\/ag-gr-hub\.github\.io\/verdigris\/files\/assets\/brand\/social-card\.png">/);
});

test('code is highlighted at build time and samples marked runnable are flagged', () => {
  const page = html('getting-started/');
  assert.match(page, /<div class="code runnable"><pre tabindex="0" data-lang="sh"><code><span class="tok-f">vg<\/span>/);
  assert.match(page, /<button type="button" class="copy" data-copy hidden>Copy<\/button>/);
});

test('the search index covers every page, with code reduced to its words', () => {
  const src = readFileSync(join(out, 'static/search-index.js'), 'utf8');
  const index = JSON.parse(src.slice(src.indexOf('=') + 1, src.lastIndexOf(';')));
  assert.equal(index.p.length, pages.length);
  const covered = new Set(index.s.map((s: unknown[]) => s[0]));
  assert.equal(covered.size, pages.length);
  const exitCodes = index.s.find((s: unknown[]) => s[1] === 'Exit codes' && index.p[s[0] as number][1] === 'cli/');
  assert.ok(exitCodes, 'the CLI exit codes section is indexed');
  assert.ok(src.length < 400_000, `search index is ${src.length} bytes`);
});

test('links between pages are relative, so the site works under any base path', () => {
  assert.equal(outPath('docs/guides/sync.md'), 'guides/sync/');
  const page = html('guides/sync/');
  assert.match(page, /href="\.\.\/\.\.\/static\/site\.css"/);
  assert.match(page, /href="\.\.\/\.\.\/store\/"/);
  const notFound = readFileSync(join(out, '404.html'), 'utf8');
  assert.match(notFound, /href="\/verdigris\/static\/site\.css"/);
});

test('admonitions and tabbed code blocks render with their roles', () => {
  const md = '> [!WARNING]\n> Use a private remote.\n\n```sh tab="bash"\necho a\n```\n```sh tab="zsh"\necho b\n```\n';
  const { html: out } = renderMarkdown(md, { link: (h: string) => h, image: () => '', html: (h: string) => h });
  assert.match(out, /<aside class="callout callout-warning" role="note" aria-label="Warning">/);
  assert.match(out, /role="tablist"/);
  assert.match(out, /role="tab"[^>]*aria-selected="true"[^>]*>bash</);
  assert.match(out, /role="tabpanel"[^>]*hidden/);
});

test('the docs have no repeated words', () => {
  assert.deepEqual(lintDocs(), []);
  assert.equal(lintText('x.md', 'Open the the file.').length, 1);
  assert.equal(lintText('x.md', 'Use `a` and `a` here.').length, 0);
});
