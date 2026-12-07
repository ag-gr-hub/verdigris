// Documentation site behaviour: theme toggle, search, copy buttons, tabs, the table of
// contents' scrollspy and the menu on narrow screens. No dependencies; every piece of
// page text is inserted with textContent.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const root = document.documentElement;
const base = root.dataset.root || './';

// ---------- theme ----------

const THEMES = ['system', 'light', 'dark'];
const themeButton = $('#_theme');
function showTheme() {
  const current = root.dataset.theme || 'system';
  themeButton.dataset.value = current;
  themeButton.setAttribute('aria-label', `Theme: ${current}. Change theme`);
  $('.theme-label', themeButton).textContent = current[0].toUpperCase() + current.slice(1);
}
themeButton.addEventListener('click', () => {
  const next = THEMES[(THEMES.indexOf(root.dataset.theme || 'system') + 1) % THEMES.length];
  if (next === 'system') delete root.dataset.theme; else root.dataset.theme = next;
  try { if (next === 'system') localStorage.removeItem('vg-docs-theme'); else localStorage.setItem('vg-docs-theme', next); } catch { /* not kept */ }
  showTheme();
});
showTheme();

// ---------- menu on narrow screens ----------

const menuButton = $('#_menu');
const side = $('#_side');
function setMenu(open) {
  menuButton.setAttribute('aria-expanded', String(open));
  side.classList.toggle('open', open);
  if (open) $('a[aria-current="page"], a', side)?.focus();
}
menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
side.addEventListener('keydown', e => {
  if (e.key === 'Escape' && side.classList.contains('open')) { setMenu(false); menuButton.focus(); }
});

// ---------- copy buttons ----------

const live = $('#_live');
function announce(text) { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 30); }

for (const button of $$('[data-copy]')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    const text = $('pre', button.parentElement).textContent.replace(/\n$/, '');
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
      announce('Copied to the clipboard');
    } catch {
      const range = document.createRange();
      range.selectNodeContents($('pre', button.parentElement));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = 'Press Ctrl+C';
      announce('Code selected; press Ctrl+C to copy');
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  });
}

// ---------- tabbed code ----------

for (const list of $$('[role="tablist"]')) {
  const tabs = $$('[role="tab"]', list);
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
  };
  list.addEventListener('click', e => { const tab = e.target.closest('[role="tab"]'); if (tab) select(tab, false); });
  list.addEventListener('keydown', e => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select(tabs[(next + tabs.length) % tabs.length], true);
  });
}

// ---------- table of contents scrollspy ----------

const tocLinks = $$('#_toc a');
if (tocLinks.length && 'IntersectionObserver' in window) {
  const targets = tocLinks.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
  const visible = new Set();
  const mark = () => {
    let current = targets.find(t => visible.has(t));
    if (!current) {
      // Between headings: the last one above the top of the window.
      current = targets.filter(t => t.getBoundingClientRect().top < 80).pop() || targets[0];
    }
    for (const a of tocLinks) {
      if (a.hash.slice(1) === current.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    }
  };
  const observer = new IntersectionObserver(entries => {
    for (const e of entries) { if (e.isIntersecting) visible.add(e.target); else visible.delete(e.target); }
    mark();
  }, { rootMargin: '-64px 0px -60% 0px' });
  for (const t of targets) observer.observe(t);
}

// ---------- search ----------

const dialog = $('#_search');
const input = $('#_search-input');
const results = $('#_search-results');
const status = $('#_search-status');
const opener = $('#_search-open');
let index = null;
let avgLength = 1;
let loading = null;
let active = -1;

function loadIndex() {
  if (index) return Promise.resolve(index);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = base + 'static/search-index.js';
      s.onload = () => { index = prepare(window.VG_SEARCH); avgLength = index.reduce((n, x) => n + x.hay.length, 0) / index.length; resolve(index); };
      s.onerror = () => { loading = null; reject(new Error('The search index could not be loaded.')); };
      document.head.append(s);
    });
  }
  return loading;
}

// Each section keeps its words lower-cased once, for prefix matching.
function prepare(data) {
  return data.s.map(([page, heading, anchor, text, words]) => {
    const [title, url] = data.p[page];
    return { title, url: url + (anchor ? '#' + anchor : ''), heading, text, hay: [title, heading, text, words].join(' ').toLowerCase(),
      head: (heading + ' ' + title).toLowerCase() };
  });
}

const terms = q => q.toLowerCase().split(/[^\p{L}\p{N}_.-]+/u).map(t => t.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean).slice(0, 8);

// Every term must appear, as a word or the start of one. Sections score by how often the
// terms occur relative to their length, with more weight for a match in the heading or
// the page title and for the whole query appearing as a phrase.
function search(q) {
  const ts = terms(q);
  if (!ts.length) return [];
  const phrase = ts.join(' ');
  const hits = [];
  for (const s of index) {
    let score = 0;
    for (const t of ts) {
      const re = new RegExp('(^|[^\\p{L}\\p{N}])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gu');
      const n = Math.min((s.hay.match(re) || []).length, 12);
      if (!n) { score = -1; break; }
      score += (n * 2.2) / (n + 1.2 * (0.25 + 0.75 * s.hay.length / avgLength));
      if (s.head.match(re)) score += 2.5;
    }
    if (score < 0) continue;
    if (ts.length > 1 && s.hay.includes(phrase)) score += 2;
    if (s.heading.toLowerCase() === q.toLowerCase().trim()) score += 3;
    hits.push({ s, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 20).map(h => h.s);
}

// Text with every match of the query's terms wrapped in <mark>, built as DOM nodes.
function marked(text, ts) {
  const frag = document.createDocumentFragment();
  if (!ts.length) { frag.append(text); return frag; }
  const re = new RegExp('(' + ts.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  let last = 0;
  for (const m of text.matchAll(re)) {
    frag.append(text.slice(last, m.index));
    const mark = document.createElement('mark');
    mark.textContent = m[0];
    frag.append(mark);
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

function snippet(text, ts) {
  const lower = text.toLowerCase();
  const at = Math.min(...ts.map(t => lower.indexOf(t)).filter(i => i >= 0), text.length);
  let start = Math.max(0, at - 60);
  if (start) start = Math.min(at, text.indexOf(' ', start) + 1 || start);
  const cut = text.slice(start, start + 180);
  return (start ? '…' : '') + cut + (start + 180 < text.length ? '…' : '');
}

function render() {
  const q = input.value;
  const ts = terms(q);
  const hits = index ? search(q) : [];
  active = hits.length ? 0 : -1;
  results.replaceChildren(...hits.map((s, i) => {
    const li = document.createElement('li');
    li.id = '_sr-' + i;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === active));
    const a = document.createElement('a');
    a.href = base + s.url;
    a.tabIndex = -1;
    const where = document.createElement('span');
    where.className = 'sr-where';
    where.append(marked(s.heading && s.heading !== s.title ? s.title + ' › ' + s.heading : s.title, ts));
    const text = document.createElement('span');
    text.className = 'sr-text';
    text.append(marked(snippet(s.text, ts), ts));
    a.append(where, text);
    li.append(a);
    return li;
  }));
  input.setAttribute('aria-activedescendant', active >= 0 ? '_sr-0' : '');
  status.textContent = !q.trim() ? 'Type to search the documentation.' : hits.length ? `${hits.length === 20 ? 'Top 20' : hits.length} result${hits.length === 1 ? '' : 's'}` : 'No results. Try fewer or shorter words.';
}

function move(by) {
  const items = $$('[role="option"]', results);
  if (!items.length) return;
  active = (active + by + items.length) % items.length;
  items.forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
  input.setAttribute('aria-activedescendant', items[active].id);
  items[active].scrollIntoView({ block: 'nearest' });
}

let returnTo = null;
function openSearch() {
  if (dialog.open) { input.focus(); return; }
  returnTo = document.activeElement && document.activeElement !== document.body ? document.activeElement : opener;
  dialog.showModal();
  input.select();
  status.textContent = 'Loading the search index…';
  loadIndex().then(render, err => { status.textContent = err.message; });
}

opener.hidden = false;
opener.addEventListener('click', openSearch);
input.addEventListener('input', () => { if (index) render(); });
input.addEventListener('keydown', e => {
  // A search field clears itself on Escape; here Escape always closes the dialog.
  if (e.key === 'Escape') { e.preventDefault(); dialog.close(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
  else if (e.key === 'Enter') {
    const a = $$('[role="option"] a', results)[active];
    if (a) { e.preventDefault(); dialog.close(); location.href = a.href; }
  }
});
results.addEventListener('click', e => { if (e.target.closest('a')) dialog.close(); });
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
// The browser restores focus itself after the close event; take it back on the next tick.
dialog.addEventListener('close', () => setTimeout(() => (returnTo?.isConnected ? returnTo : opener).focus(), 0));

document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); openSearch(); }
  else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openSearch(); }
});
if (/Mac|iPhone|iPad/.test(navigator.platform)) $('.kbd-mod', opener).textContent = '⌘';
