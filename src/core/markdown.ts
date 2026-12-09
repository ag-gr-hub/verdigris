// Turns hand-written Markdown notes into candidate findings and tasks.
//
// Two shapes are understood. Plain notes: every list item or paragraph becomes a
// finding, checkbox items become tasks, and headings can set the date ("## 2026-03-01")
// or the type ("## Pitfalls"). Findings files from similar tools, which put a date
// heading over typed bullets with an id comment, parse the same way; their withdrawn
// entries (struck through, marked superseded or retracted, or folded into <details>)
// are left out and counted.

import type { FindingType } from './types.ts';

export interface NoteCandidate { kind: 'finding' | 'task'; text: string; type?: FindingType; created: string; done?: boolean; ref?: string; line: number }
export interface ParsedNotes { format: 'markdown' | 'findings'; items: NoteCandidate[]; withdrawn: number }

const TYPES: readonly FindingType[] = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
const HEADING_TYPES: [RegExp, FindingType][] = [
  [/^decisions?$/, 'decision'],
  [/^(pitfalls?|gotchas?|caveats?|traps?)$/, 'pitfall'],
  [/^(patterns?|conventions?|practices?|how ?tos?)$/, 'pattern'],
  [/^(bugs?|issues?|known (bugs|issues))$/, 'bug'],
  [/^(workarounds?|fixes|hacks?)$/, 'workaround'],
  [/^(context|background|notes?)$/, 'context'],
];
const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const LIST = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)$/;
const CHECK = /^\[([ xX])\]\s+(.*)$/;
const WITHDRAWN = /\b(superseded|retracted|status[:\s"]*(superseded|retracted))\b/i;

function validDate(d: string): boolean {
  const t = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}

// Inline Markdown that reads fine as plain text is kept; only noise is removed.
function tidy(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\s+/g, ' ')
    .trim();
}

// phren writes generated digests into its files between marker comments, such as
// a "## Now" summary of archived findings. They restate other entries, so they are
// blanked (keeping line numbers). A start marker with no end hides only itself.
const DIGEST_START = /<!--\s*phren:(now|knows):start\b/;
export function dropDigests(lines: string[]): string[] {
  const out = [...lines];
  for (let i = 0; i < out.length; i++) {
    const start = DIGEST_START.exec(out[i]!);
    if (!start) continue;
    const end = new RegExp(`<!--\\s*phren:${start[1]}:end\\s*-->`);
    let j = i;
    while (j < out.length && !end.test(out[j]!)) j++;
    if (j === out.length) {
      j = i;
      while (j < out.length && !out[j]!.slice(j === i ? start.index : 0).includes('-->')) j++;
      if (j === out.length) j = i;
    }
    for (let k = i; k <= j; k++) out[k] = '';
    i = j;
  }
  return out;
}

export function parseNotes(content: string, fallbackDate: string): ParsedNotes {
  const lines = dropDigests(content.replace(/^﻿/, '').split(/\r?\n/));
  const items: NoteCandidate[] = [];
  let withdrawn = 0;
  let date = fallbackDate;
  let type: FindingType | undefined;
  let typeLevel = 0;
  let current: { item: NoteCandidate; indent: number; raw: string[] } | undefined;
  let paragraph: { start: number; raw: string[] } | undefined;
  let fence: string | undefined;
  let inDetails = 0;
  let inComment = false;
  const findingsFormat = /<!--\s*(fid|id):f?[0-9a-f]{8}/.test(content);

  const flushItem = () => {
    if (!current) return;
    const raw = current.raw.join(' ');
    const text = tidy(raw);
    const struck = /^~~.*~~$/.test(text);
    if (struck || (findingsFormat && WITHDRAWN.test(raw.match(/<!--[\s\S]*?-->/g)?.join(' ') ?? ''))) withdrawn++;
    else if (text) items.push({ ...current.item, text });
    current = undefined;
  };
  const flushParagraph = () => {
    if (!paragraph) return;
    const text = tidy(paragraph.raw.join(' '));
    if (text && !/^~~.*~~$/.test(text)) items.push(withPrefix({ kind: 'finding', text, created: date, line: paragraph.start + 1, ...(type ? { type } : {}) }, text));
    paragraph = undefined;
  };
  const flush = () => { flushItem(); flushParagraph(); };

  // A leading "[pitfall]", "Pitfall:" or "2026-03-01:" on an item sets its type or date.
  // Some tools scope the tag, as in "[context: billing]"; the scope is dropped.
  function withPrefix(item: NoteCandidate, text: string): NoteCandidate {
    let rest = text;
    for (;;) {
      const tag = /^\[(\w+)(?::[^\]]*)?\]\s*|^(\w+):\s+/.exec(rest);
      const word = (tag?.[1] ?? tag?.[2] ?? '').toLowerCase();
      if (tag && (TYPES as readonly string[]).includes(word)) { item.type = word as FindingType; rest = rest.slice(tag[0].length); continue; }
      const d = /^(\d{4}-\d{2}-\d{2})[:\s–-]+\s*/.exec(rest);
      if (d && validDate(d[1]!)) { item.created = d[1]!; rest = rest.slice(d[0].length); continue; }
      break;
    }
    item.text = rest;
    return item;
  }

  lines.forEach((line, i) => {
    // Front matter at the very top.
    if (i === 0 && line === '---') { fence = '---'; return; }
    if (fence) {
      if ((fence === '---' && line === '---') || (fence !== '---' && line.trim().startsWith(fence))) fence = undefined;
      return;
    }
    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceOpen) { flush(); fence = fenceOpen[1]!; return; }
    if (inComment) { if (line.includes('-->')) inComment = false; return; }
    if (/^\s*<!--/.test(line) && !line.includes('-->')) { inComment = true; return; }
    if (/<details\b/i.test(line)) { flush(); inDetails++; }
    if (inDetails) {
      if (LIST.test(line)) withdrawn++;
      if (/<\/details>/i.test(line)) inDetails--;
      return;
    }

    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const title = tidy(heading[2]!);
      const level = heading[1]!.length;
      // A heading at or above the one that set the type ends that section.
      if (level <= typeLevel) { type = undefined; typeLevel = 0; }
      const d = DATE.exec(title);
      if (d && validDate(d[1]!) && title.replace(d[1]!, '').replace(/[\s:–-]/g, '').length < 12) date = d[1]!;
      else if (level > 1) {
        const lower = title.toLowerCase();
        const found = HEADING_TYPES.find(([re]) => re.test(lower))?.[1];
        if (found) { type = found; typeLevel = level; }
      }
      return;
    }
    if (!line.trim()) { flush(); return; }
    if (/^\s*(\|.*\||[-*_]{3,}|<\/?\w[^>]*>)\s*$/.test(line)) { flush(); return; }
    if (/^\s*<!--.*-->\s*$/.test(line)) {
      // A comment on its own line under an item belongs to that item (findings files keep metadata there).
      if (current) current.raw.push(line.trim());
      return;
    }

    const list = LIST.exec(line);
    if (list) {
      const indent = list[1]!.replace(/\t/g, '    ').length;
      if (current && indent > current.indent) { current.raw.push(list[2]!); return; }
      flush();
      const body = list[2]!;
      const check = CHECK.exec(body);
      const item: NoteCandidate = check
        ? { kind: 'task', text: '', created: date, done: check[1] !== ' ', line: i + 1 }
        : { kind: 'finding', text: '', created: date, line: i + 1, ...(type ? { type } : {}) };
      const raw = check ? check[2]! : body;
      const ref = /<!--[^>]*?\b(?:fid|id):(f?[0-9a-f]{8})\b/.exec(raw)?.[1];
      if (ref) item.ref = ref;
      const pre = withPrefix(item, tidy(raw));
      // Keep the item's comments with its text: the withdrawn check reads them.
      current = { item: pre, indent, raw: [pre.text, ...(raw.match(/<!--[\s\S]*?-->/g) ?? [])] };
      return;
    }
    if (current && /^\s+\S/.test(line)) { current.raw.push(line.trim()); return; }
    flushItem();
    if (paragraph) paragraph.raw.push(line.trim());
    else paragraph = { start: i, raw: [line.trim()] };
  });
  flush();
  return { format: findingsFormat ? 'findings' : 'markdown', items, withdrawn };
}

// The same words compare equal however they are spaced, cased or punctuated at the end.
export function noteKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.;:!,]+$/, '').trim();
}
