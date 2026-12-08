// The Markdown formats of FINDINGS.md and tasks.md: metadata comments, parsing and
// writing lines so that hand-written content survives a rewrite.

import type { Finding, FindingStatus, FindingType, Task } from './types.ts';
import { FINDING_STATUSES, FINDING_TYPES, isoDate, stableId } from './validate.ts';
import { splitLines, type Lines } from './files.ts';

// IDs written on more than one line of a findings or tasks file. A sync that kept
// both sides of a conflicting change leaves one of these for someone to settle.
export function duplicateIds(content: string): string[] {
  const seen = new Map<string, number>();
  for (const m of content.matchAll(/<!--[^\n]*?\bid:([ft][0-9a-f]{8})\b/g)) seen.set(m[1]!, (seen.get(m[1]!) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
}


export type Meta = Map<string, string>;

export function parseMeta(raw: string | undefined): Meta {
  const m: Meta = new Map();
  if (!raw) return m;
  for (const part of raw.trim().split(/\s+/)) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    let v = part.slice(i + 1);
    try { v = decodeURIComponent(v); } catch { /* keep raw */ }
    m.set(part.slice(0, i), v);
  }
  return m;
}

export function formatMeta(m: Meta, order: string[]): string {
  const keys = [...order.filter((k) => m.has(k)), ...[...m.keys()].filter((k) => !order.includes(k))];
  return keys
    .filter((k) => m.get(k) !== undefined && m.get(k) !== '')
    .map((k) => `${k}:${encodeURIComponent(m.get(k)!).replace(/%2F/g, '/')}`)
    .join(' ');
}


export const DATE_HEADING = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/;
export const BULLET = /^- (?:\[([A-Za-z]+)\]\s+)?(.*?)(?:\s*<!--(.*?)-->)?\s*$/;
export const FINDING_META_ORDER = ['id', 'source', 'status', 'supersededBy', 'contradicts', 'reason', 'changed', 'pinned', 'review', 'suggested', 'confidence', 'paths', 'commit', 'date'];

export interface ParsedFinding { finding: Finding; line: number; meta: Meta; tag?: string }

// Text that begins with '[' or '\\' is stored with a leading backslash so a
// literal "[decision] ..." is never read back as a type tag.
export function escapeLead(text: string): string {
  return /^[[\\]/.test(text) ? `\\${text}` : text;
}

export function unescapeLead(text: string): string {
  return text.startsWith('\\') ? text.slice(1) : text;
}

// Ids for lines written by hand: content plus occurrence index among all lines
// with the same text (identified or not), so pinning one line's id never shifts
// another's. A clash with an explicit id moves to the next free slot.
export class DerivedIds {
  private readonly seen = new Map<string, number>();
  private readonly used: Set<string>;
  private readonly prefix: string;
  private readonly project: string;
  constructor(prefix: string, project: string, explicit: Iterable<string>) {
    this.prefix = prefix;
    this.project = project;
    this.used = new Set(explicit);
  }
  // Every matching line must pass through here, in file order.
  idFor(text: string, explicitId: string | undefined): string {
    const n = (this.seen.get(text) ?? 0) + 1;
    this.seen.set(text, n);
    if (explicitId) return explicitId;
    for (let k = n; ; k++) {
      const id = stableId(this.prefix, this.project, text, String(k));
      if (!this.used.has(id)) { this.used.add(id); return id; }
    }
  }
}

export function parseFindings(project: string, content: string, today = isoDate(new Date())): ParsedFinding[] {
  const out: ParsedFinding[] = [];
  let date: string | undefined;
  const { lines } = splitLines(content);
  const explicit = [...content.matchAll(/<!--[^\n]*?\bid:(f[0-9a-f]{8})\b/g)].map((m) => m[1]!);
  const derived = new DerivedIds('f', project, explicit);
  lines.forEach((line, i) => {
    if (line.startsWith('#')) {
      const h = DATE_HEADING.exec(line);
      date = h ? h[1] : undefined;
      return;
    }
    if (!line.startsWith('- ')) return;
    const b = BULLET.exec(line);
    if (!b) return;
    const meta = parseMeta(b[3]);
    let tag = b[1];
    let text = b[2] ?? '';
    let type: FindingType | undefined;
    if (tag) {
      const lower = tag.toLowerCase() as FindingType;
      if (FINDING_TYPES.includes(lower)) type = lower;
      else { text = `[${tag}] ${text}`; tag = undefined; }
    }
    text = unescapeLead(text.trim());
    if (!text) return;
    // A bullet counts as a finding if it carries an id or sits under a date heading.
    if (!meta.has('id') && !date) return;
    const id = derived.idFor(text, meta.get('id'));
    const status = meta.get('status') as FindingStatus | undefined;
    const finding: Finding = {
      id,
      project,
      text,
      status: status && FINDING_STATUSES.includes(status) ? status : 'active',
      created: date ?? meta.get('date') ?? today,
    };
    if (type) finding.type = type;
    if (meta.get('source')) finding.source = meta.get('source');
    if (meta.get('supersededBy')) finding.supersededBy = meta.get('supersededBy');
    if (meta.get('reason')) finding.reason = meta.get('reason');
    if (meta.size > 1) {
      const others = meta.get('contradicts')?.split(',').filter(Boolean);
      if (others?.length) finding.contradicts = others;
      if (meta.get('pinned') === '1') finding.pinned = true;
      if (meta.get('review') === 'pending') finding.review = true;
      if (meta.get('suggested') === '1') finding.suggested = true;
      const confidence = meta.has('confidence') ? Number(meta.get('confidence')) : NaN;
      if (confidence >= 0 && confidence <= 1) finding.confidence = confidence;
      const paths = meta.get('paths')?.split(',').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
      if (paths?.length) finding.paths = paths;
      if (/^[0-9a-f]{7,40}$/.test(meta.get('commit') ?? '')) finding.commit = meta.get('commit');
    }
    out.push({ finding, line: i, meta, tag });
  });
  return out;
}

export function formatFindingLine(f: Finding, meta: Meta, needsDate: boolean): string {
  const m: Meta = new Map(meta);
  m.set('id', f.id);
  m.set('status', f.status);
  if (f.source) m.set('source', f.source); else m.delete('source');
  if (f.supersededBy) m.set('supersededBy', f.supersededBy); else m.delete('supersededBy');
  if (f.reason) m.set('reason', f.reason); else m.delete('reason');
  if (f.pinned) m.set('pinned', '1'); else m.delete('pinned');
  if (f.review) m.set('review', 'pending'); else m.delete('review');
  if (f.suggested) m.set('suggested', '1'); else m.delete('suggested');
  if (f.confidence !== undefined) m.set('confidence', String(f.confidence)); else m.delete('confidence');
  // Each path escapes its own commas, so the list survives one level of decoding.
  if (f.paths?.length) m.set('paths', f.paths.map((p) => p.replace(/%/g, '%25').replace(/,/g, '%2C')).join(',')); else m.delete('paths');
  if (f.commit) m.set('commit', f.commit); else m.delete('commit');
  if (needsDate) m.set('date', f.created);
  const tag = f.type ? `[${f.type}] ` : '';
  return `- ${tag}${escapeLead(f.text)} <!-- ${formatMeta(m, FINDING_META_ORDER)} -->`;
}

// Index of the last non-blank line in the section that starts at `heading`.
export function sectionEnd(lines: string[], heading: number): number {
  let end = heading;
  for (let i = heading + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith('#')) break;
    if (l.trim()) end = i;
  }
  return end;
}

export function insertUnderDate(l: Lines, date: string, line: string): void {
  const { lines } = l;
  const h = lines.findIndex((x) => DATE_HEADING.exec(x)?.[1] === date);
  if (h >= 0) {
    const end = sectionEnd(lines, h);
    if (end === h) lines.splice(h + 1, 0, '', line);
    else lines.splice(end + 1, 0, line);
    return;
  }
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  if (lines.length) lines.push('');
  lines.push(`## ${date}`, '', line, '');
}


export const TASK_LINE = /^- \[( |x|X)\] (.*?)(?:\s*<!--(.*?)-->)?\s*$/;
export const TASK_META_ORDER = ['id', 'date', 'done'];

export interface ParsedTask { task: Task; line: number; meta: Meta }

export function parseTasks(project: string, content: string, today = isoDate(new Date())): ParsedTask[] {
  const out: ParsedTask[] = [];
  const explicit = [...content.matchAll(/<!--[^\n]*?\bid:(t[0-9a-f]{8})\b/g)].map((m) => m[1]!);
  const derived = new DerivedIds('t', project, explicit);
  splitLines(content).lines.forEach((line, i) => {
    const m = TASK_LINE.exec(line);
    if (!m) return;
    const text = (m[2] ?? '').trim();
    if (!text) return;
    const meta = parseMeta(m[3]);
    const id = derived.idFor(text, meta.get('id'));
    out.push({
      task: { id, project, text, done: m[1] !== ' ', created: meta.get('date') ?? today },
      line: i,
      meta,
    });
  });
  return out;
}

export function formatTaskLine(t: Task, meta: Meta): string {
  const m: Meta = new Map(meta);
  m.set('id', t.id);
  m.set('date', t.created);
  return `- [${t.done ? 'x' : ' '}] ${t.text} <!-- ${formatMeta(m, TASK_META_ORDER)} -->`;
}
