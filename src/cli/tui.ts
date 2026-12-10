// A terminal dashboard: projects on the left, findings on the right, search and a
// detail view. The model and the renderer are plain functions so they can be tested
// without a terminal; run() wires them to raw keyboard input and the alternate screen.

import type { Finding, SearchHit, Task } from '../core/types.ts';
import type { FindingHistory } from '../core/store.ts';
import { colourEnabled, paint, plural } from './style.ts';

export interface TuiSource {
  listProjects(): string[];
  getFindings(project: string): Finding[];
  getTasks(project: string): Task[];
  search(query: string, opts?: { project?: string; limit?: number }): SearchHit[];
  findingHistory(project: string, id: string): FindingHistory;
  reviewQueue(project?: string): unknown[];
}

export type Key =
  | 'up' | 'down' | 'left' | 'right' | 'pageup' | 'pagedown' | 'home' | 'end'
  | 'enter' | 'escape' | 'tab' | 'backspace' | 'quit' | { char: string };

interface Row { project: string; id: string; text: string; type?: string; date?: string; status?: string; kind: 'finding' | 'doc' | 'task'; pinned?: boolean }

export interface Model {
  projects: string[];          // index 0 is every project
  project: number;
  focus: 'projects' | 'rows';
  rows: Row[];
  row: number;
  query: string;               // the search being typed or shown
  typing: boolean;
  searched: boolean;
  detail?: FindingHistory;
  detailScroll: number;
  counts: { findings: number; tasks: number; review: number };
  message: string;
  done: boolean;
}

const ALL = 'All projects';
const visible = (f: Finding) => f.status === 'active' || f.status === 'contradicted';

function findingRows(src: TuiSource, project: string | undefined, projects: string[]): Row[] {
  const names = project ? [project] : projects;
  const rows: Row[] = [];
  for (const p of names) {
    for (const f of src.getFindings(p)) {
      if (visible(f)) rows.push({ project: p, id: f.id, text: f.text, type: f.type, date: f.created, status: f.status, kind: 'finding', pinned: f.pinned });
    }
  }
  return rows.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.project.localeCompare(b.project));
}

function selectedProject(m: Model): string | undefined {
  return m.project === 0 ? undefined : m.projects[m.project];
}

export function load(src: TuiSource, previous?: Model): Model {
  const names = src.listProjects();
  const keep = previous ? Math.max(0, names.indexOf(previous.projects[previous.project] ?? '') + 1) : 0;
  const m: Model = previous
    ? { ...previous, projects: [ALL, ...names], project: previous.project === 0 ? 0 : keep }
    : { projects: [ALL, ...names], project: 0, focus: 'rows', rows: [], row: 0, query: '', typing: false, searched: false, detailScroll: 0, counts: { findings: 0, tasks: 0, review: 0 }, message: '', done: false };
  return refreshRows(src, m);
}

function refreshRows(src: TuiSource, m: Model): Model {
  const project = selectedProject(m);
  const names = m.projects.slice(1);
  const rows = m.searched && m.query
    ? src.search(m.query, { project, limit: 100 }).map((h) => ({ project: h.project, id: h.id, text: h.snippet, type: h.type, date: h.created, kind: h.kind, pinned: h.pinned }))
    : findingRows(src, project, names);
  const scope = project ? [project] : names;
  const counts = {
    findings: scope.reduce((n, p) => n + src.getFindings(p).filter(visible).length, 0),
    tasks: scope.reduce((n, p) => n + src.getTasks(p).filter((t) => !t.done).length, 0),
    review: src.reviewQueue(project).length,
  };
  return { ...m, rows, row: Math.min(m.row, Math.max(0, rows.length - 1)), counts };
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(n, Math.max(0, max)));

export function update(src: TuiSource, m: Model, key: Key, pageSize = 10): Model {
  m = { ...m, message: '' };
  if (key === 'quit' && !m.typing) return { ...m, done: true };

  if (m.typing) {
    if (key === 'enter') return refreshRows(src, { ...m, typing: false, searched: !!m.query.trim(), query: m.query.trim(), row: 0, focus: 'rows' });
    if (key === 'escape') return refreshRows(src, { ...m, typing: false, searched: false, query: '', row: 0 });
    if (key === 'backspace') return { ...m, query: m.query.slice(0, -1) };
    if (key === 'quit') return { ...m, done: true };
    if (typeof key === 'object' && key.char >= ' ') return { ...m, query: (m.query + key.char).slice(0, 200) };
    return m;
  }

  if (m.detail) {
    if (key === 'escape' || key === 'left' || key === 'backspace' || (typeof key === 'object' && key.char === 'q')) return { ...m, detail: undefined, detailScroll: 0 };
    if (key === 'down' || (typeof key === 'object' && key.char === 'j')) return { ...m, detailScroll: m.detailScroll + 1 };
    if (key === 'up' || (typeof key === 'object' && key.char === 'k')) return { ...m, detailScroll: Math.max(0, m.detailScroll - 1) };
    if (key === 'pagedown') return { ...m, detailScroll: m.detailScroll + pageSize };
    if (key === 'pageup') return { ...m, detailScroll: Math.max(0, m.detailScroll - pageSize) };
    return m;
  }

  const char = typeof key === 'object' ? key.char : '';
  if (char === 'q') return { ...m, done: true };
  if (char === '/') return { ...m, typing: true, query: m.searched ? m.query : '' };
  if (char === 'r') return { ...load(src, m), message: 'Reloaded' };
  if (key === 'escape' && m.searched) return refreshRows(src, { ...m, searched: false, query: '', row: 0 });
  if (key === 'tab' || key === 'left' || key === 'right') {
    const focus = key === 'left' ? 'projects' : key === 'right' ? 'rows' : m.focus === 'projects' ? 'rows' : 'projects';
    return { ...m, focus };
  }
  const move = key === 'down' || char === 'j' ? 1 : key === 'up' || char === 'k' ? -1
    : key === 'pagedown' ? pageSize : key === 'pageup' ? -pageSize : key === 'home' ? -Infinity : key === 'end' ? Infinity : 0;
  if (move) {
    if (m.focus === 'projects') {
      const project = clamp(m.project + (Number.isFinite(move) ? move : move > 0 ? m.projects.length : -m.projects.length), m.projects.length - 1);
      return project === m.project ? m : refreshRows(src, { ...m, project, row: 0 });
    }
    return { ...m, row: clamp(m.row + (Number.isFinite(move) ? move : move > 0 ? m.rows.length : -m.rows.length), m.rows.length - 1) };
  }
  if (key === 'enter') {
    if (m.focus === 'projects') return { ...m, focus: 'rows' };
    const row = m.rows[m.row];
    if (!row) return m;
    if (row.kind !== 'finding') return { ...m, message: row.kind === 'task' ? 'That is a task. Tasks show in vg tasks list.' : 'That is the project summary.' };
    try { return { ...m, detail: src.findingHistory(row.project, row.id), detailScroll: 0 }; }
    catch { return { ...m, message: 'That finding is no longer there. Press r to reload.' }; }
  }
  return m;
}

// ---------- rendering ----------

const ESC = '\x1b[';
const width = (s: string) => [...s].length;

function fit(text: string, w: number): string {
  const flat = text.replace(/[\r\n\t]+/g, ' ');
  if (w <= 0) return '';
  const chars = [...flat];
  return chars.length <= w ? flat + ' '.repeat(w - chars.length) : chars.slice(0, Math.max(0, w - 1)).join('') + '…';
}

export function wrap(text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (width(line) + 1 + width(word) <= w) line += ' ' + word;
      else { out.push(line); line = word; }
      while (width(line) > w) { out.push([...line].slice(0, w).join('')); line = [...line].slice(w).join(''); }
    }
    out.push(line);
  }
  return out;
}

const TYPE_TAG: Record<string, string> = { decision: 'DEC', pitfall: 'PIT', pattern: 'PAT', bug: 'BUG', workaround: 'WRK', context: 'CTX' };

export function render(m: Model, cols: number, lines: number, colour = false): string[] {
  const c = (text: string, tone: Parameters<typeof paint>[1]) => paint(text, tone, colour);
  const invert = (text: string) => (colour ? `${ESC}7m${text}${ESC}27m` : text);
  cols = Math.max(cols, 40);
  lines = Math.max(lines, 10);
  const out: string[] = [];
  const project = m.projects[m.project] ?? ALL;
  const head = ` verdigris  ${project}  ${plural(m.counts.findings, 'finding')} · ${plural(m.counts.tasks, 'open task')} · ${m.counts.review} to review`;
  out.push(c(fit(head, cols), 'bold'));
  out.push(c('─'.repeat(cols), 'muted'));
  const body = lines - 4;

  if (m.detail) {
    const { finding: f, history, contradicts } = m.detail;
    const text: string[] = [];
    text.push(...wrap(f.text, cols - 4).map((l) => '  ' + l), '');
    const facts: [string, string | undefined][] = [
      ['Project', f.project], ['Type', f.type ?? 'untyped'], ['Status', f.status], ['Recorded', f.created], ['Id', f.id],
      ['Source', f.source], ['Confidence', f.confidence?.toString()], ['Pinned', f.pinned ? 'yes' : undefined],
      ['Review', f.review ? 'waiting' : undefined], ['Reason', f.reason], ['Superseded by', f.supersededBy],
    ];
    for (const [k, v] of facts) {
      if (v) text.push(...wrap(v, cols - 18).map((l, i) => '  ' + (i ? '' : k).padEnd(15) + l));
    }
    if (history.length > 1) {
      text.push('', '  History, oldest first');
      for (const h of history) text.push(...wrap(`${h.id === f.id ? '›' : '·'} ${h.created} ${h.status}: ${h.text}`, cols - 6).map((l, i) => (i ? '      ' : '    ') + l));
    }
    if (contradicts.length) {
      text.push('', '  In conflict with');
      for (const x of contradicts) text.push(...wrap(`· ${x.id}: ${x.text}`, cols - 6).map((l, i) => (i ? '      ' : '    ') + l));
    }
    const scroll = Math.min(m.detailScroll, Math.max(0, text.length - body));
    for (let i = 0; i < body; i++) out.push(fit(text[scroll + i] ?? '', cols));
  } else {
    const left = Math.min(28, Math.max(16, Math.floor(cols * 0.25)));
    const right = cols - left - 3;
    const listTitle = m.searched ? `Search: ${m.query}  (${m.rows.length})` : `Findings (${m.rows.length})`;
    const pTop = Math.max(0, Math.min(m.project - Math.floor((body - 1) / 2), m.projects.length - (body - 1)));
    const rTop = Math.max(0, Math.min(m.row - Math.floor((body - 1) / 2), m.rows.length - (body - 1)));
    for (let i = 0; i < body; i++) {
      let l: string;
      if (i === 0) l = c(fit(' Projects', left), m.focus === 'projects' ? 'verdigris' : 'muted');
      else {
        const k = pTop + i - 1;
        const name = m.projects[k];
        const cell = name === undefined ? ' '.repeat(left) : fit((k === m.project ? '› ' : '  ') + name, left);
        l = name !== undefined && k === m.project && m.focus === 'projects' ? invert(cell) : k === m.project ? c(cell, 'copper') : cell;
      }
      let r: string;
      if (i === 0) r = c(fit(' ' + listTitle, right), m.focus === 'rows' ? 'verdigris' : 'muted');
      else {
        const k = rTop + i - 1;
        const row = m.rows[k];
        if (!row) r = i === 1 && !m.rows.length ? fit(m.searched ? '  Nothing matches.' : '  No findings yet.', right) : ' '.repeat(right);
        else {
          const tag = row.kind === 'finding' ? (TYPE_TAG[row.type ?? ''] ?? '···') : row.kind === 'task' ? 'TSK' : 'DOC';
          const flags = (row.pinned ? '*' : ' ') + (row.status === 'contradicted' ? '!' : ' ');
          const prefix = `${k === m.row ? '›' : ' '} ${tag}${flags}${(row.date ?? '').slice(0, 10).padEnd(10)} `;
          const meta = m.project === 0 ? ` ${row.project}` : '';
          const cell = fit(prefix + row.text, right - width(meta)) + meta;
          r = k === m.row && m.focus === 'rows' ? invert(cell) : cell;
        }
      }
      out.push(l + c(' │ ', 'muted') + r);
    }
  }

  out.push(c('─'.repeat(cols), 'muted'));
  const keys = m.typing ? `Search: ${m.query}█   Enter search · Esc cancel`
    : m.detail ? 'Esc back · ↑↓ scroll · q back'
      : m.message || '↑↓ move · Tab switch pane · Enter open · / search' + (m.searched ? ' · Esc clear' : '') + ' · r reload · q quit';
  out.push(fit(' ' + keys, cols));
  return out;
}

// ---------- terminal ----------

export function parseKeys(data: string): Key[] {
  const keys: Key[] = [];
  const named: [string, Key][] = [
    ['\x1b[A', 'up'], ['\x1b[B', 'down'], ['\x1b[C', 'right'], ['\x1b[D', 'left'], ['\x1bOA', 'up'], ['\x1bOB', 'down'],
    ['\x1bOC', 'right'], ['\x1bOD', 'left'], ['\x1b[5~', 'pageup'], ['\x1b[6~', 'pagedown'], ['\x1b[H', 'home'], ['\x1b[F', 'end'],
    ['\x1b[1~', 'home'], ['\x1b[4~', 'end'], ['\r', 'enter'], ['\n', 'enter'], ['\t', 'tab'], ['\x7f', 'backspace'], ['\b', 'backspace'],
    ['\x03', 'quit'], ['\x04', 'quit'],
  ];
  let i = 0;
  outer: while (i < data.length) {
    for (const [seq, key] of named) {
      if (data.startsWith(seq, i)) { keys.push(key); i += seq.length; continue outer; }
    }
    if (data[i] === '\x1b') {
      // A lone escape, or an unknown sequence: skip the sequence and treat it as escape.
      const m = /^\x1b(\[[0-9;]*[A-Za-z~])?/.exec(data.slice(i))!;
      keys.push('escape');
      i += m[0].length;
      continue;
    }
    const ch = String.fromCodePoint(data.codePointAt(i)!);
    if (ch >= ' ') keys.push({ char: ch });
    i += ch.length;
  }
  return keys;
}

export async function run(src: TuiSource): Promise<void> {
  const input = process.stdin;
  const output = process.stdout;
  const colour = colourEnabled(output);
  let model = load(src);
  const draw = () => {
    const rows = render(model, output.columns ?? 80, output.rows ?? 24, colour);
    output.write(`${ESC}H` + rows.map((r) => r + `${ESC}K`).join('\r\n') + `${ESC}J`);
  };
  const restore = () => {
    output.write(`${ESC}?25h${ESC}?1049l`);
    if (input.isTTY) input.setRawMode(false);
    input.pause();
  };
  output.write(`${ESC}?1049h${ESC}?25l`);
  input.setRawMode(true);
  input.setEncoding('utf8');
  input.resume();
  process.on('exit', restore);
  output.on('resize', draw);
  draw();
  try {
    await new Promise<void>((resolve) => {
      input.on('data', (data: string) => {
        for (const key of parseKeys(data)) {
          try { model = update(src, model, key, Math.max(1, (output.rows ?? 24) - 5)); }
          catch (e) { model = { ...model, message: e instanceof Error ? e.message.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s'"`:,;)]+){2,}/g, '[path]') : 'Something went wrong' }; }
          if (model.done) { resolve(); return; }
        }
        draw();
      });
    });
  } finally {
    output.off('resize', draw);
    process.off('exit', restore);
    restore();
  }
}
