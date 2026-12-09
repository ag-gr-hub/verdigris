// A small Markdown renderer for the documentation site. It covers what the docs use:
// headings with GitHub-style anchors, paragraphs, emphasis, code, links, images, tables,
// nested lists, block quotes, GitHub alerts (> [!NOTE]), fenced code with attributes,
// HTML blocks and comments. Output is plain HTML strings; every text run is escaped.

import { highlight } from './highlight.mjs';

export const escape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens.
export function slug(text) {
  return text.toLowerCase().trim()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

// Fence info such as: sh runnable tab="bash" title="Install"
export function parseInfo(info) {
  const out = { lang: '', flags: new Set(), attrs: {} };
  const parts = info.match(/[\w-]+="[^"]*"|\S+/g) ?? [];
  parts.forEach((p, i) => {
    const m = /^([\w-]+)="([^"]*)"$/.exec(p);
    if (m) out.attrs[m[1]] = m[2];
    else if (i === 0) out.lang = p.toLowerCase();
    else out.flags.add(p);
  });
  return out;
}

const ALERTS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };

export function renderMarkdown(source, ctx) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  const used = new Map();
  const code = [];
  const anchor = text => {
    const base = slug(text) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  const html = blocks(lines, { ...ctx, anchor, headings, code });
  return { html, headings, code };
}

function blocks(lines, ctx) {
  const out = [];
  let i = 0;
  const isBlank = l => !l.trim();
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    // Fenced code. Consecutive fences that carry tab="…" become one tabbed block.
    const fence = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      const group = [];
      let j = i;
      for (;;) {
        const f = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(lines[j] ?? '');
        if (!f) break;
        const indent = f[1].length;
        const body = [];
        j++;
        while (j < lines.length && !new RegExp('^\\s*' + f[2][0] + '{' + f[2].length + ',}\\s*$').test(lines[j])) {
          body.push(lines[j].slice(Math.min(indent, lines[j].search(/\S|$/))));
          j++;
        }
        j++;
        group.push({ info: parseInfo(f[3].trim()), text: body.join('\n') });
        if (!group[0].info.attrs.tab) break;
        let k = j;
        while (k < lines.length && isBlank(lines[k])) k++;
        const next = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(lines[k] ?? '');
        if (!next || !parseInfo(next[3].trim()).attrs.tab) break;
        j = k;
      }
      out.push(group.length > 1 || group[0].info.attrs.tab ? tabs(group, ctx) : codeBlock(group[0], ctx));
      i = j;
      continue;
    }

    // HTML comments are dropped; HTML blocks pass through.
    if (/^\s*<!--/.test(line)) {
      while (i < lines.length && !lines[i].includes('-->')) i++;
      i++;
      continue;
    }
    if (/^\s*<(details|summary|picture|div|figure|table|p|img|br|iframe|section|h1)\b/i.test(line) || /^\s*<\/(details|div|figure|section)>/i.test(line)) {
      const start = i;
      while (i < lines.length && !isBlank(lines[i])) i++;
      out.push(ctx.html ? ctx.html(lines.slice(start, i).join('\n')) : lines.slice(start, i).join('\n'));
      continue;
    }

    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      const level = h[1].length;
      const text = h[2];
      const plain = inlineText(text);
      const id = ctx.anchor(plain);
      ctx.headings.push({ level, text: plain, id });
      const inner = inline(text, ctx);
      out.push(level === 1
        ? `<h1 id="${id}">${inner}</h1>`
        : `<h${level} id="${id}">${inner}<a class="anchor" href="#${id}" aria-label="Link to this section: ${escape(plain)}">#</a></h${level}>`);
      i++;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      const alert = /^\[!(\w+)\]\s*$/.exec(body[0] ?? '');
      if (alert && ALERTS[alert[1].toUpperCase()]) {
        const kind = alert[1].toLowerCase();
        out.push(`<aside class="callout callout-${kind}" role="note" aria-label="${ALERTS[alert[1].toUpperCase()]}"><p class="callout-title">${ALERTS[alert[1].toUpperCase()]}</p>${blocks(body.slice(1), ctx)}</aside>`);
      } else out.push(`<blockquote>${blocks(body, ctx)}</blockquote>`);
      continue;
    }

    // Tables: a header row, a delimiter row, then rows.
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      const cells = r => splitRow(r);
      const head = cells(line);
      const aligns = cells(lines[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) { rows.push(cells(lines[i])); i++; }
      const cell = (tag, c, k) => `<${tag}${aligns[k] ? ` class="align-${aligns[k]}"` : ''}>${inline(c, ctx)}</${tag}>`;
      out.push(`<div class="table-wrap" tabindex="0" role="region" aria-label="Table"><table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => cell('td', r[k] ?? '', k)).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }

    const item = /^(\s*)([-*+]|\d+[.)])\s+/.exec(line);
    if (item) { const r = list(lines, i, ctx); out.push(r.html); i = r.next; continue; }

    // Paragraph: until a blank line or the start of another block.
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && !(para.length && /^(\s*)(`{3,}|~{3,}|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i]))) { para.push(lines[i]); i++; }
    const text = para.join('\n');
    // A paragraph that is only an image (or a linked image) becomes a figure-like block.
    out.push(`<p>${inline(text, ctx)}</p>`);
  }
  return out.join('\n');
}

function splitRow(row) {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let k = 0; k < r.length; k++) {
    const ch = r[k];
    if (ch === '\\' && r[k + 1] === '|') { cur += '|'; k++; continue; }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function list(lines, start, ctx) {
  const first = /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[start]);
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let i = start;
  let loose = false;
  while (i < lines.length) {
    const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
    const contentIndent = m[0].length - m[3].length;
    const body = [m[3]];
    i++;
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) {
        // A blank line continues the item only if the next line is indented into it.
        const next = lines[i + 1] ?? '';
        if (next.trim() && next.search(/\S/) >= contentIndent) { body.push(''); i++; loose = true; continue; }
        break;
      }
      const sib = /^(\s*)([-*+]|\d+[.)])\s+/.exec(l);
      if (sib && sib[1].length <= indent) break;
      if (l.search(/\S/) < contentIndent && !sib && /^(\s*)(`{3,}|#{1,6}\s|>)/.test(l)) break;
      body.push(l.search(/\S/) >= contentIndent ? l.slice(contentIndent) : l.trimStart());
      i++;
    }
    items.push(body);
    if (i < lines.length && !lines[i].trim()) {
      const k = i + 1;
      const sib = /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[k] ?? '');
      if (sib && sib[1].length === indent) { loose = true; i = k; }
    }
  }
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
  const lis = items.map(body => {
    const task = /^\[( |x|X)\]\s+/.exec(body[0]);
    if (task) body[0] = body[0].slice(task[0].length);
    const multi = body.some(l => /^(\s*)([-*+]|\d+[.)])\s+|^```|^>/.test(l)) || body.includes('');
    let inner = multi || loose ? blocks(body, ctx) : inline(body.join('\n'), ctx);
    if (!loose && multi) inner = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    const box = task ? `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''} aria-label="${task[1] !== ' ' ? 'Done' : 'Open'}"> ` : '';
    return `<li${task ? ' class="task"' : ''}>${box}${inner}</li>`;
  });
  return { html: `<${tag}${startAttr}>${lis.join('')}</${tag}>`, next: i };
}

function codeBlock({ info, text }, ctx) {
  const lang = info.lang === 'shell' || info.lang === 'bash' || info.lang === 'console' ? 'sh' : info.lang;
  ctx.code.push({ lang, text, runnable: info.flags.has('runnable'), attrs: info.attrs });
  const label = info.attrs.title ? `<p class="code-title">${escape(info.attrs.title)}</p>` : '';
  return `<div class="code${info.flags.has('runnable') ? ' runnable' : ''}">${label}<pre tabindex="0"${lang ? ` data-lang="${escape(lang)}"` : ''}><code>${highlight(text, lang)}</code></pre><button type="button" class="copy" data-copy hidden>Copy</button></div>`;
}

let tabGroups = 0;
function tabs(group, ctx) {
  const id = 'tabs-' + (++tabGroups);
  const buttons = group.map((g, k) => `<button type="button" role="tab" id="${id}-t${k}" aria-controls="${id}-p${k}" aria-selected="${k === 0}" tabindex="${k === 0 ? 0 : -1}" data-tab="${escape(g.info.attrs.tab)}">${escape(g.info.attrs.tab)}</button>`).join('');
  const panels = group.map((g, k) => `<div role="tabpanel" id="${id}-p${k}" aria-labelledby="${id}-t${k}"${k ? ' hidden' : ''}>${codeBlock({ info: { ...g.info, attrs: { ...g.info.attrs, title: undefined } }, text: g.text }, ctx)}</div>`).join('');
  return `<div class="tabs"><div role="tablist" aria-label="${escape(group[0].info.attrs.title || 'Variants')}">${buttons}</div>${panels}</div>`;
}

// ---------- inline ----------

export function inlineText(s) {
  return s.replace(/`([^`]+)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^\w*])\*([^*]+)\*(?![\w*])/g, '$1$2').replace(/(^|[^\w])__?([^_]+?)__?(?!\w)/g, '$1$2').replace(/<[^>]+>/g, '').replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1').trim();
}

export function inline(s, ctx) {
  const parts = [];
  let i = 0;
  let text = '';
  const flush = () => { if (text) { parts.push(emph(escape(text))); text = ''; } };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && /[\\`*_{}[\]()#+\-.!|<>]/.test(s[i + 1] ?? '')) { text += s[i + 1]; i += 2; continue; }
    if (ch === '`') {
      const run = /^`+/.exec(s.slice(i))[0];
      const end = s.indexOf(run, i + run.length);
      if (end > -1) {
        flush();
        parts.push(`<code>${escape(s.slice(i + run.length, end).replace(/^ (.*) $/, '$1'))}</code>`);
        i = end + run.length;
        continue;
      }
    }
    if (ch === '!' && s[i + 1] === '[') {
      const m = /^!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)/.exec(s.slice(i));
      if (m) { flush(); parts.push(ctx.image(m[2], m[1], m[3])); i += m[0].length; continue; }
    }
    if (ch === '*' && s[i + 1] === '*' && s[i + 2] && !/\s/.test(s[i + 2])) {
      // Bold that wraps a link or code span: its markers fall in separate text runs.
      const end = s.indexOf('**', i + 2);
      const inner = end > i + 2 ? s.slice(i + 2, end) : '';
      if (inner && /[\[`]/.test(inner) && !/\s$/.test(inner)) {
        flush();
        parts.push('<strong>' + inline(inner, ctx) + '</strong>');
        i = end + 2;
        continue;
      }
    }
    if (ch === '[') {
      const m = /^\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*([^)\s]*)(?:\s+"([^"]*)")?\s*\)/.exec(s.slice(i));
      if (m) {
        flush();
        const href = ctx.link(m[2]);
        const external = /^https?:/.test(href);
        parts.push(`<a href="${escape(href)}"${external ? ' rel="noopener"' : ''}>${inline(m[1], ctx)}</a>`);
        i += m[0].length;
        continue;
      }
    }
    if (ch === '<') {
      const comment = /^<!--[\s\S]*?-->/.exec(s.slice(i));
      if (comment) { i += comment[0].length; continue; }
      const auto = /^<(https?:\/\/[^>\s]+)>/.exec(s.slice(i));
      if (auto) { flush(); parts.push(`<a href="${escape(auto[1])}" rel="noopener">${escape(auto[1])}</a>`); i += auto[0].length; continue; }
      const tag = /^<\/?(kbd|br|sup|sub|abbr|span|em|strong|code|img|picture|source)\b[^>]*>/i.exec(s.slice(i));
      if (tag) { flush(); parts.push(ctx.html ? ctx.html(tag[0]) : tag[0]); i += tag[0].length; continue; }
    }
    if (ch === '\n') { text += ' '; i++; continue; }
    text += ch;
    i++;
  }
  flush();
  return parts.join('');
}

// Emphasis on escaped text that holds no code or links.
function emph(s) {
  return s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>');
}
