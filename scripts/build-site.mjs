// Builds the documentation site from the Markdown in this repository into site/.
// No dependencies, no network: plain HTML pages with relative links, so the site works
// under any base path and from a local file server. Scripts and styles are external
// files, so every page runs under a strict content security policy.
//
//   node scripts/build-site.mjs [--out DIR]
//
// SITE_URL  the published address, for canonical links and the social card
//           (default https://ag-gr-hub.github.io/verdigris/)
// SITE_BASE the path the site is served under, for the 404 page, which is served at
//           any depth (default: the path of SITE_URL)

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { escape, inlineText, renderMarkdown } from './site/markdown.mjs';
import { checkSite } from './site/check.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = 'https://github.com/ag-gr-hub/verdigris';
const SITE_URL = (process.env.SITE_URL || 'https://ag-gr-hub.github.io/verdigris/').replace(/\/?$/, '/');
const SITE_BASE = (process.env.SITE_BASE || new URL(SITE_URL).pathname).replace(/\/?$/, '/').replace(/^\/?/, '/');

// ---------- the pages, in reading order ----------

// [source, short label for the sidebar]. Output paths come from outPath().
const agentPages = readdirSync(join(ROOT, 'docs/agents')).filter(f => f.endsWith('.md')).sort().map(f => [`docs/agents/${f}`]);
export const NAV = [
  ['Start', [['README.md', 'Home'], ['docs/getting-started.md', 'Get started'], ['docs/concepts.md'], ['docs/about.md', 'Why “Verdigris”']]],
  ['Guides', [['docs/guides/agents-daily.md', 'Working with an agent'], ['docs/guides/sync.md', 'Sync and teams'], ['docs/guides/import.md', 'Importing notes'],
    ['docs/guides/retention-review.md'], ['docs/guides/backup.md'], ['docs/guides/upgrading.md'], ['docs/web.md', 'The web viewer'], ['docs/store.md', 'Store layout and sync']]],
  ['Reference', [['docs/cli.md', 'CLI'], ['docs/mcp.md', 'MCP tools'], ['docs/configuration.md'], ['docs/formats.md', 'File formats'], ['docs/web-api.md', 'Web API']]],
  ['Agents', [['docs/agents.md', 'Compatibility'], ...agentPages, ['docs/hooks.md', 'Hooks']]],
  ['Internals', [['docs/architecture.md'], ['docs/search.md', 'Search internals'], ['docs/security.md', 'Security model']]],
  ['Project', [['docs/troubleshooting.md', 'Troubleshooting and FAQ'], ['docs/contributing.md', 'Development'], ['CONTRIBUTING.md', 'Contributing'],
    ['SECURITY.md', 'Security policy'], ['docs/brand.md', 'Brand'], ['CHANGELOG.md', 'Changelog']]],
];

const SPECIAL = { 'README.md': '', 'CHANGELOG.md': 'changelog/', 'CONTRIBUTING.md': 'contributing/', 'SECURITY.md': 'security-policy/', 'docs/contributing.md': 'development/' };
export function outPath(src) {
  if (src in SPECIAL) return SPECIAL[src];
  return src.replace(/^docs\//, '').replace(/\.md$/, '') + '/';
}

// Files outside the pages that the site serves: copied under files/ with their repository path.
const COPY_DIRS = ['docs/brand', 'assets/brand'];
const FILES = 'files/';
const PUBLISHED_FILES = 'https://ag-gr-hub.github.io/verdigris/files/';

// ---------- helpers ----------

const read = p => readFileSync(join(ROOT, p), 'utf8');
// A relative URL from one output folder ('' is the site root, others end in '/') to a
// page folder or a file.
function rel(from, to) {
  const r = posix.relative('/' + from, '/' + to);
  if (!r) return './';
  return r + (to === '' || to.endsWith('/') ? '/' : '');
}

// Width and height from an image's header, so the browser reserves its space.
function imageSize(file) {
  const b = readFileSync(file);
  const ext = extname(file).toLowerCase();
  if (ext === '.png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (ext === '.gif') return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (ext === '.jpg' || ext === '.jpeg') {
    for (let i = 2; i < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (ext === '.svg') {
    const s = b.toString('utf8', 0, 2000);
    const w = /<svg[^>]*\swidth="([\d.]+)/.exec(s), h = /<svg[^>]*\sheight="([\d.]+)/.exec(s);
    if (w && h) return [Math.round(+w[1]), Math.round(+h[1])];
    const vb = /viewBox="[\d.]+ [\d.]+ ([\d.]+) ([\d.]+)"/.exec(s);
    if (vb) return [Math.round(+vb[1]), Math.round(+vb[2])];
  }
  return null;
}

const ICONS = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  theme: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  github: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2"/></svg>',
};

// ---------- building ----------

export function build({ out = join(ROOT, 'site') } = {}) {
  const pages = [];
  for (const [group, items] of NAV) for (const [src, label] of items) pages.push({ src, label, group, out: outPath(src) });
  const bySrc = new Map(pages.map(p => [p.src, p]));
  const copies = new Set();       // repository paths to copy under files/

  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'static'), { recursive: true });

  // Links between source files become links between pages; other repository files are
  // either copied (docs and brand assets) or linked on GitHub.
  const resolver = page => (href, { asset = false } = {}) => {
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href) || href.startsWith('#')) return href;
    const [path, hash = ''] = href.split('#');
    const target = posix.normalize(posix.join(posix.dirname(page.src), decodeURIComponent(path)));
    if (target.startsWith('..')) throw new Error(`${page.src}: link leaves the repository: ${href}`);
    const linked = bySrc.get(target);
    if (linked) return rel(page.out, linked.out) + (hash ? '#' + hash : '');
    if (!existsSync(join(ROOT, target))) throw new Error(`${page.src}: link to a missing file: ${href}`);
    const copyable = /^(docs|assets)\//.test(target) && !target.endsWith('.md') && statSync(join(ROOT, target)).isFile();
    if (copyable || asset) {
      copies.add(target);
      return rel(page.out, FILES + target) + (hash ? '#' + hash : '');
    }
    const kind = statSync(join(ROOT, target)).isDirectory() ? 'tree' : 'blob';
    return `${REPO}/${kind}/main/${target}${hash ? '#' + hash : ''}`;
  };

  // Raw HTML in the Markdown: links and sources are rewritten like Markdown links, and
  // inline styles and event handlers are refused, as the policy would block them.
  const rawHtml = (link, page) => raw => {
    if (/\son\w+\s*=|\sstyle\s*=|<script|<style/i.test(raw)) throw new Error(`inline script or style in the docs: ${raw.slice(0, 80)}`);
    // Published file URLs (the README needs them on npm) point at the bundled copies.
    raw = raw.replaceAll(PUBLISHED_FILES, '');
    // Images from other sites, such as badges, are dropped with their links: the policy
    // would block them. A paragraph left empty goes too.
    raw = raw.replace(/<a\b[^>]*>\s*<img\b[^>]*\ssrc="(?:[a-z]+:)?\/\/[^"]*"[^>]*>\s*<\/a>/gi, '').replace(/<img\b[^>]*\ssrc="(?:[a-z]+:)?\/\/[^"]*"[^>]*>/gi, '');
    if (/^\s*<p\b[^>]*>\s*<\/p>\s*$/i.test(raw)) return '';
    // A picture with a dark-scheme source follows the site's theme switch instead of the
    // system setting: it becomes the two images the header's wordmark also uses.
    raw = raw.replace(/<picture>\s*<source\s+media="\(prefers-color-scheme: dark\)"\s+srcset="([^"]+)">\s*(<img\b[^>]*>)\s*<\/picture>/gi,
      (m, dark, img) => img.replace('<img', '<img class="wm-light"') + img.replace('<img', '<img class="wm-dark"').replace(/\ssrc="[^"]*"/, ` src="${dark}"`).replace(/\salt="[^"]*"/, ' alt=""'));
    // An image given only a width gets the height its file's proportions call for.
    raw = raw.replace(/<img\b[^>]*>/g, tag => {
      const src = /\ssrc="([^"]+)"/.exec(tag)?.[1];
      const width = /\swidth="(\d+)"/.exec(tag)?.[1];
      if (!src || !width || /\sheight=/.test(tag) || /^[a-z]+:/i.test(src)) return tag;
      const size = imageSize(join(ROOT, posix.normalize(posix.join(posix.dirname(page.src), src))));
      return size ? tag.replace(/\swidth="\d+"/, m => `${m} height="${Math.round(width * size[1] / size[0])}"`) : tag;
    });
    return raw
      .replace(/\b(src|href)="([^"]+)"/g, (m, attr, v) => `${attr}="${escape(link(v, { asset: attr === 'src' }))}"`)
      .replace(/\bsrcset="([^"]+)"/g, (m, v) => `srcset="${escape(link(v, { asset: true }))}"`);
  };

  for (const page of pages) {
    const source = read(page.src);
    const link = resolver(page);
    const ctx = {
      link: href => link(href),
      image: (src, alt, title) => {
        // README images need published URLs on npm and bundled files on the site.
        if (page.src === 'README.md' && src.startsWith(PUBLISHED_FILES)) src = src.slice(PUBLISHED_FILES.length);
        const url = link(src, { asset: true });
        const local = !/^[a-z]+:/i.test(src) ? join(ROOT, posix.normalize(posix.join(posix.dirname(page.src), src))) : null;
        const size = local ? imageSize(local) : null;
        return `<img src="${escape(url)}" alt="${escape(alt)}"${title ? ` title="${escape(title)}"` : ''}${size ? ` width="${size[0]}" height="${size[1]}"` : ''} loading="lazy" decoding="async">`;
      },
      html: rawHtml(link, page),
    };
    const { html, headings } = renderMarkdown(source, ctx);
    const h1 = headings.find(h => h.level === 1);
    page.title = h1 ? h1.text : page.label;
    page.label ??= page.title;
    page.html = html;
    page.headings = headings;
    page.generated = /^<!-- Written by scripts\/gen-reference/.test(source);
    page.description = describe(html);
  }

  for (const [i, page] of pages.entries()) {
    const file = join(out, page.out, 'index.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, layout(page, pages, pages[i - 1], pages[i + 1]));
  }

  for (const target of copies) {
    mkdirSync(dirname(join(out, FILES, target)), { recursive: true });
    copyFileSync(join(ROOT, target), join(out, FILES, target));
  }
  // The visual brand guide is linked from the brand page and loads its own files.
  for (const dir of COPY_DIRS) cpSync(join(ROOT, dir), join(out, FILES, dir), { recursive: true, filter: f => !/\.(mjs|md)$/.test(f) });

  for (const f of ['site.css', 'print.css', 'site.js', 'theme.js']) copyFileSync(join(ROOT, 'scripts/site/static', f), join(out, 'static', f));
  copyFileSync(join(ROOT, 'assets/brand/tokens.css'), join(out, 'static/tokens.css'));
  writeFileSync(join(out, 'static/search-index.js'), 'self.VG_SEARCH=' + JSON.stringify(searchIndex(pages)) + ';\n');
  writeFileSync(join(out, '404.html'), notFound(pages));
  writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(p => `  <url><loc>${escape(SITE_URL + p.out)}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n`);
  writeFileSync(join(out, '.nojekyll'), '');
  return { pages, out };
}

// The first paragraph's text, for the description meta tag.
function describe(html) {
  const p = /<p>([\s\S]*?)<\/p>/.exec(html.replace(/<p><img[^>]*><\/p>|<p><picture[\s\S]*?<\/picture><\/p>/g, ''));
  const text = p ? p[1].replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() : '';
  return text.length > 200 ? text.slice(0, 197).replace(/\s+\S*$/, '') + '…' : text;
}

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

function head(page, r, { title, description, canonical }) {
  const card = SITE_URL + FILES + 'assets/brand/social-card.png';
  return `<!DOCTYPE html>
<html lang="en" data-root="${r}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
${canonical ? `<link rel="canonical" href="${escape(canonical)}">\n` : ''}<meta property="og:type" content="website">
<meta property="og:site_name" content="Verdigris">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
${canonical ? `<meta property="og:url" content="${escape(canonical)}">\n` : ''}<meta property="og:image" content="${escape(card)}">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta property="og:image:alt" content="Verdigris: project memory in plain Markdown">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#F7F5EB" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#112522" media="(prefers-color-scheme: dark)">
<link rel="icon" href="${r}${FILES}assets/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="${r}${FILES}assets/brand/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${r}${FILES}assets/brand/favicon-180.png">
<link rel="stylesheet" href="${r}static/tokens.css">
<link rel="stylesheet" href="${r}static/site.css">
<link rel="stylesheet" href="${r}static/print.css" media="print">
<script src="${r}static/theme.js"></script>
<script src="${r}static/site.js" defer></script>
</head>`;
}

function topBar(r) {
  return `<a class="skip" href="#_main">Skip to content</a>
<header class="top">
<button type="button" class="btn menu" id="_menu" aria-controls="_side" aria-expanded="false" aria-label="Menu">${ICONS.menu}</button>
<a class="brand" href="${r}" aria-label="Verdigris documentation home"><img class="wm-light" src="${r}${FILES}assets/brand/wordmark-light.svg" alt="" width="130" height="28"><img class="wm-dark" src="${r}${FILES}assets/brand/wordmark-dark.svg" alt="" width="130" height="28"></a>
<div class="top-actions">
<button type="button" class="btn search-open" id="_search-open" aria-label="Search the documentation" aria-keyshortcuts="Control+K /" hidden>${ICONS.search}<span class="label">Search</span><span class="keys"><kbd class="kbd-mod">Ctrl</kbd><kbd>K</kbd></span></button>
<button type="button" class="btn theme" id="_theme" aria-label="Change theme">${ICONS.theme}<span class="theme-label">System</span></button>
<a class="btn github" href="${REPO}">${ICONS.github}<span>GitHub</span></a>
</div>
</header>`;
}

function searchDialog() {
  return `<dialog class="search" id="_search" aria-label="Search the documentation">
<div class="search-field">${ICONS.search}<input id="_search-input" type="search" role="combobox" aria-expanded="true" aria-controls="_search-results" aria-autocomplete="list" aria-label="Search" placeholder="Search the documentation" autocomplete="off" spellcheck="false"></div>
<p class="search-status" id="_search-status" role="status"></p>
<ul class="search-results" id="_search-results" role="listbox" aria-label="Results"></ul>
<p class="search-foot"><kbd>↑</kbd> <kbd>↓</kbd> to choose, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close</p>
</dialog>
<p class="visually-hidden" id="_live" aria-live="polite"></p>`;
}

function sidebar(current, pages, r) {
  const groups = NAV.map(([group]) => {
    const items = pages.filter(p => p.group === group).map(p =>
      `<li><a href="${rel(current.out, p.out)}"${p === current ? ' aria-current="page"' : ''}>${escape(p.label)}</a></li>`);
    // The per-agent pages sit under the compatibility page.
    const agents = items.filter((_, i) => pages.filter(p => p.group === group)[i].src.startsWith('docs/agents/'));
    const rest = items.filter(x => !agents.includes(x));
    if (agents.length) rest.splice(1, 0, `<li><ul aria-label="Agents">${agents.join('')}</ul></li>`);
    return `<h2 id="nav-${group.toLowerCase()}">${group}</h2><ul aria-labelledby="nav-${group.toLowerCase()}">${rest.join('')}</ul>`;
  });
  return `<nav class="side" id="_side" aria-label="Documentation">${groups.join('')}</nav>`;
}

function toc(page) {
  const items = page.headings.filter(h => h.level === 2 || h.level === 3);
  if (items.length < 2) return '<aside class="toc" aria-hidden="true"></aside>';
  return `<aside class="toc" aria-labelledby="_toc-title"><h2 id="_toc-title">On this page</h2><nav id="_toc" aria-labelledby="_toc-title"><ul>${items.map(h =>
    `<li class="h${h.level}"><a href="#${escape(h.id)}">${escape(inlineText(h.text))}</a></li>`).join('')}</ul></nav></aside>`;
}

function layout(page, pages, prev, next) {
  const r = rel(page.out, '');
  const title = page.src === 'README.md' ? 'Verdigris: project memory in plain Markdown' : `${page.title} · Verdigris`;
  const pager = (prev || next) ? `<nav class="pager" aria-label="Previous and next pages">${prev ? `<a class="prev" href="${rel(page.out, prev.out)}" rel="prev"><span>Previous</span>${escape(prev.label)}</a>` : ''}${next ? `<a class="next" href="${rel(page.out, next.out)}" rel="next"><span>Next</span>${escape(next.label)}</a>` : ''}</nav>` : '';
  const edit = page.generated
    ? `This page is generated from the code by <a href="${REPO}/blob/main/scripts/gen-reference.mjs">scripts/gen-reference.mjs</a>.`
    : `<a class="edit" href="${REPO}/edit/main/${page.src}">Edit this page on GitHub</a>`;
  return `${head(page, r, { title, description: page.description, canonical: SITE_URL + page.out })}
<body${page.src === 'README.md' ? ' class="home"' : ''}>
${topBar(r)}
<div class="layout">
${sidebar(page, pages, r)}
<main id="_main" tabindex="-1">
<article class="doc">
${page.html}
</article>
${pager}
<p class="page-meta">${edit}</p>
</main>
${toc(page)}
</div>
<footer class="site-foot"><p>Verdigris is MIT licensed. <a href="${REPO}">Source on GitHub</a> · <a href="${r}changelog/">Changelog</a></p></footer>
${searchDialog()}
</body>
</html>
`;
}

// The 404 page is served at any depth, so its links start from the base path.
function notFound(pages) {
  const r = SITE_BASE;
  const page = { out: '', headings: [] };
  const list = pages.filter(p => ['README.md', 'docs/getting-started.md', 'docs/cli.md', 'docs/mcp.md', 'docs/troubleshooting.md'].includes(p.src));
  return `${head(page, r, { title: 'Page not found · Verdigris', description: 'This page does not exist.', canonical: '' })}
<body>
${topBar(r)}
<div class="layout">
<nav class="side" id="_side" aria-label="Documentation"><h2 id="nav-start">Start here</h2><ul aria-labelledby="nav-start">${list.map(p => `<li><a href="${r}${p.out}">${escape(p.label)}</a></li>`).join('')}</ul></nav>
<main id="_main" tabindex="-1">
<article class="doc">
<h1>Page not found</h1>
<p>There is no page at this address. It may have moved when the documentation was reorganised.</p>
<p>Search with the box above, or press <kbd>/</kbd>, or start from one of these:</p>
<ul>${list.map(p => `<li><a href="${r}${p.out}">${escape(p.title)}</a></li>`).join('')}</ul>
</article>
</main>
</div>
${searchDialog()}
</body>
</html>
`;
}

// ---------- search index ----------

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// One entry per section (the text between headings). Prose is kept for snippets; code
// contributes its distinct words only, which keeps the index small.
export function searchIndex(pages) {
  const p = pages.map(page => [page.title, page.out]);
  const s = [];
  pages.forEach((page, i) => {
    const parts = page.html.split(/(?=<h[1-4] id=")/);
    for (const part of parts) {
      const h = /^<h[1-4] id="([^"]+)">([\s\S]*?)<a class="anchor"/.exec(part);
      const codeWords = new Set();
      const prose = part
        .replace(/<pre[\s\S]*?<\/pre>/g, m => { for (const w of decode(m.replace(/<[^>]+>/g, ' ')).match(/[A-Za-z_][\w.-]{2,}/g) ?? []) codeWords.add(w.replace(/[.-]+$/, '')); return ' '; })
        .replace(/^<h[1-4][\s\S]*?<\/h[1-4]>/, ' ')
        .replace(/<(button|svg)[\s\S]*?<\/\1>/g, ' ')
        .replace(/<[^>]+>/g, ' ');
      const text = decode(prose).replace(/\s+/g, ' ').trim();
      const heading = h ? decode(h[2].replace(/<[^>]+>/g, '')).trim() : page.title;
      const lower = text.toLowerCase();
      const words = [...codeWords].filter(w => !lower.includes(w.toLowerCase())).join(' ');
      if (!text && !words && !h) continue;
      s.push([i, heading, h && h[1] !== slugOf(page.title) ? h[1] : '', text, words]);
    }
  });
  return { p, s };
}
const slugOf = t => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

// ---------- command line ----------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : join(ROOT, 'site');
  const started = Date.now();
  const { pages } = build({ out });
  const problems = checkSite(out, { base: SITE_BASE, root: ROOT });
  const size = dirSize(out);
  console.log(`Built ${pages.length} pages and a 404 page into ${relative(process.cwd(), out) || '.'} in ${Date.now() - started} ms: ${(size / 1024).toFixed(0)} KB in all.`);
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`${problems.length} problem${problems.length === 1 ? '' : 's'} found.`);
    process.exitCode = 1;
  }
}

function dirSize(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? dirSize(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
}
