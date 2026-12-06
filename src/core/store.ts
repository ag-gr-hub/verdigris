// Markdown-backed store with a rebuildable SQLite FTS5 index.
//
// Everything lives in this one module on purpose: tests and the CLI run the
// .ts sources directly under --experimental-strip-types, which cannot resolve
// relative '.js' specifiers to '.ts' files. Only type imports cross files.

import {
  closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Finding, FindingStatus, FindingType, SearchHit, SearchOptions, SessionRecord, Store, Task,
} from './types.js';

export const FINDING_TYPES: readonly FindingType[] = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
export const FINDING_STATUSES: readonly FindingStatus[] = ['active', 'superseded', 'retracted', 'contradicted'];

const FINDINGS_FILE = 'FINDINGS.md';
const TASKS_FILE = 'tasks.md';
const SUMMARY_FILE = 'summary.md';
const SESSIONS_DIR = '.sessions';
const INDEX_FILE = '.index.db';
const SCHEMA_VERSION = '2';
export const STORE_GITIGNORE_LINES: readonly string[] = ['.index.db', '.index.db-*', '*.lock', '.sessions/*.lock', '*.tmp'];

export class VerdigrisError extends Error {
  code: 'NOT_FOUND' | 'INVALID' | 'LOCKED';
  constructor(code: VerdigrisError['code'], message: string) {
    super(message);
    this.name = 'VerdigrisError';
    this.code = code;
  }
}

// ---------- small helpers ----------

export function newId(prefix: 'f' | 't' | 's', taken?: Set<string>): string {
  for (;;) {
    const id = prefix + randomBytes(4).toString('hex');
    if (!taken || !taken.has(id)) return id;
  }
}

function stableId(prefix: string, ...parts: string[]): string {
  return prefix + createHash('sha1').update(parts.join('\0')).digest('hex').slice(0, 8);
}

export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function validProjectName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name);
}

function checkProject(name: string): void {
  if (!validProjectName(name)) throw new VerdigrisError('INVALID', `invalid project name: ${JSON.stringify(name)}`);
}

// Single line, and nothing that could close our metadata comment early.
function cleanText(text: string): string {
  const t = text.replace(/\s+/g, ' ').replace(/<!--/g, '<! --').replace(/-->/g, '-- >').trim();
  if (!t) throw new VerdigrisError('INVALID', 'text is empty');
  return t;
}

export function writeFileAtomic(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

// Cross-process mutex around read-modify-write of one file.
function withLock<T>(path: string, fn: () => T): T {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) { unlinkSync(lock); continue; }
      } catch { continue; }
      if (Date.now() > deadline) throw new VerdigrisError('LOCKED', `timed out waiting for ${lock}`);
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch { /* ignore */ } }
}

function readText(path: string): string | undefined {
  try { return readFileSync(path, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

// Line-preserving view of a file so untouched lines survive a rewrite byte for byte.
interface Lines { lines: string[]; eol: string }

function splitLines(content: string): Lines {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  return { lines: content.split(/\r?\n/), eol };
}

function joinLines(l: Lines): string {
  return l.lines.join(l.eol);
}

// ---------- metadata comments ----------

type Meta = Map<string, string>;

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
    .map((k) => `${k}:${encodeURIComponent(m.get(k)!)}`)
    .join(' ');
}

// ---------- FINDINGS.md ----------

const DATE_HEADING = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/;
const BULLET = /^- (?:\[([A-Za-z]+)\]\s+)?(.*?)(?:\s*<!--(.*?)-->)?\s*$/;
const FINDING_META_ORDER = ['id', 'source', 'status', 'supersededBy', 'contradicts', 'reason', 'date'];

interface ParsedFinding { finding: Finding; line: number; meta: Meta; tag?: string }

export function parseFindings(project: string, content: string, today = isoDate(new Date())): ParsedFinding[] {
  const out: ParsedFinding[] = [];
  const seen = new Map<string, number>();
  let date: string | undefined;
  const { lines } = splitLines(content);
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
    text = text.trim();
    if (!text) return;
    // A bullet counts as a finding if it carries an id or sits under a date heading.
    if (!meta.has('id') && !date) return;
    let id = meta.get('id');
    if (!id) {
      const n = (seen.get(text) ?? 0) + 1;
      seen.set(text, n);
      id = stableId('f', project, text, String(n));
    }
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
    out.push({ finding, line: i, meta, tag });
  });
  return out;
}

function formatFindingLine(f: Finding, meta: Meta, needsDate: boolean): string {
  const m: Meta = new Map(meta);
  m.set('id', f.id);
  m.set('status', f.status);
  if (f.source) m.set('source', f.source); else m.delete('source');
  if (f.supersededBy) m.set('supersededBy', f.supersededBy); else m.delete('supersededBy');
  if (f.reason) m.set('reason', f.reason); else m.delete('reason');
  if (needsDate) m.set('date', f.created);
  const tag = f.type ? `[${f.type}] ` : '';
  return `- ${tag}${f.text} <!-- ${formatMeta(m, FINDING_META_ORDER)} -->`;
}

// Index of the last non-blank line in the section that starts at `heading`.
function sectionEnd(lines: string[], heading: number): number {
  let end = heading;
  for (let i = heading + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith('#')) break;
    if (l.trim()) end = i;
  }
  return end;
}

function insertUnderDate(l: Lines, date: string, line: string): void {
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

// ---------- tasks.md ----------

const TASK_LINE = /^- \[( |x|X)\] (.*?)(?:\s*<!--(.*?)-->)?\s*$/;
const TASK_META_ORDER = ['id', 'date', 'done'];

interface ParsedTask { task: Task; line: number; meta: Meta }

export function parseTasks(project: string, content: string, today = isoDate(new Date())): ParsedTask[] {
  const out: ParsedTask[] = [];
  const seen = new Map<string, number>();
  splitLines(content).lines.forEach((line, i) => {
    const m = TASK_LINE.exec(line);
    if (!m) return;
    const text = (m[2] ?? '').trim();
    if (!text) return;
    const meta = parseMeta(m[3]);
    let id = meta.get('id');
    if (!id) {
      const n = (seen.get(text) ?? 0) + 1;
      seen.set(text, n);
      id = stableId('t', project, text, String(n));
    }
    out.push({
      task: { id, project, text, done: m[1] !== ' ', created: meta.get('date') ?? today },
      line: i,
      meta,
    });
  });
  return out;
}

function formatTaskLine(t: Task, meta: Meta): string {
  const m: Meta = new Map(meta);
  m.set('id', t.id);
  m.set('date', t.created);
  return `- [${t.done ? 'x' : ' '}] ${t.text} <!-- ${formatMeta(m, TASK_META_ORDER)} -->`;
}

// ---------- scoring ----------

// Half-life in days per finding type; undefined means no decay.
const HALF_LIFE: Record<FindingType | 'untagged', number | undefined> = {
  decision: undefined,
  pattern: 365,
  pitfall: 365,
  workaround: 60,
  bug: 30,
  context: 30,
  untagged: 120,
};

export function decayFactor(type: FindingType | undefined, created: string | undefined, now: Date): number {
  const half = HALF_LIFE[type ?? 'untagged'];
  if (!half || !created) return 1;
  const t = Date.parse(`${created}T00:00:00`);
  if (Number.isNaN(t)) return 1;
  const age = Math.max(0, (now.getTime() - t) / 86_400_000);
  return Math.max(0.05, 0.5 ** (age / half));
}

// Turns free text into a safe FTS5 expression: quoted terms OR'd together.
export function sanitizeQuery(query: string): string {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => w.length >= 2);
  const uniq = [...new Set(words)].slice(0, 24);
  return uniq.map((w) => (w.length >= 3 ? `"${w}"*` : `"${w}"`)).join(' OR ');
}

// ---------- store ----------

export interface OpenStoreOptions { now?: () => Date }

interface IndexRow {
  body: string; project: string; kind: SearchHit['kind']; id: string;
  type: string; status: string; created: string;
}

export class VerdigrisStore implements Store {
  readonly root: string;
  private db: DatabaseSync | undefined;
  private readonly now: () => Date;

  constructor(root?: string, opts: OpenStoreOptions = {}) {
    this.root = resolve(root ?? process.env.VERDIGRIS_HOME ?? join(homedir(), '.verdigris'));
    this.now = opts.now ?? (() => new Date());
  }

  private today(): string { return isoDate(this.now()); }

  private projectDir(project: string): string {
    checkProject(project);
    return join(this.root, project);
  }

  private ensureRoot(): void {
    mkdirSync(this.root, { recursive: true });
    const gi = join(this.root, '.gitignore');
    const cur = readText(gi) ?? '';
    const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()));
    const missing = STORE_GITIGNORE_LINES.filter((l) => !have.has(l));
    if (!missing.length) return;
    const sep = cur && !cur.endsWith('\n') ? '\n' : '';
    writeFileAtomic(gi, `${cur}${sep}${missing.join('\n')}\n`);
  }

  private ensureProject(project: string): string {
    const dir = this.projectDir(project);
    this.ensureRoot();
    mkdirSync(dir, { recursive: true });
    const f = join(dir, FINDINGS_FILE);
    if (!existsSync(f)) writeFileAtomic(f, `# ${project} findings\n`);
    const t = join(dir, TASKS_FILE);
    if (!existsSync(t)) writeFileAtomic(t, `# ${project} tasks\n`);
    return dir;
  }

  listProjects(): string[] {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(this.root, { withFileTypes: true }); } catch { return []; }
    return entries
      .filter((e) => e.isDirectory() && validProjectName(e.name))
      .map((e) => e.name)
      .sort();
  }

  addProject(name: string, summary?: string): void {
    const dir = this.ensureProject(name);
    const s = join(dir, SUMMARY_FILE);
    if (summary !== undefined) writeFileAtomic(s, summary.endsWith('\n') ? summary : `${summary}\n`);
    else if (!existsSync(s)) writeFileAtomic(s, `# ${name}\n`);
  }

  getSummary(project: string): string | undefined {
    return readText(join(this.projectDir(project), SUMMARY_FILE));
  }

  // ---- findings ----

  private findingsPath(project: string): string {
    return join(this.projectDir(project), FINDINGS_FILE);
  }

  addFinding(project: string, text: string, opts: { type?: FindingType; source?: string } = {}): Finding {
    if (opts.type && !FINDING_TYPES.includes(opts.type)) throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    const clean = cleanText(text);
    const source = opts.source ? opts.source.replace(/\s+/g, '-') : undefined;
    this.ensureProject(project);
    const path = this.findingsPath(project);
    return withLock(path, () => {
      const content = readText(path) ?? `# ${project} findings\n`;
      const today = this.today();
      const existing = parseFindings(project, content, today);
      const finding: Finding = {
        id: newId('f', new Set(existing.map((p) => p.finding.id))),
        project,
        text: clean,
        status: 'active',
        created: today,
      };
      if (opts.type) finding.type = opts.type;
      if (source) finding.source = source;
      const l = splitLines(content);
      insertUnderDate(l, today, formatFindingLine(finding, new Map(), false));
      writeFileAtomic(path, joinLines(l));
      return finding;
    });
  }

  getFindings(project: string, opts: { status?: FindingStatus } = {}): Finding[] {
    const content = readText(this.findingsPath(project));
    if (content === undefined) return [];
    const all = parseFindings(project, content, this.today()).map((p) => p.finding);
    return opts.status ? all.filter((f) => f.status === opts.status) : all;
  }

  getFinding(project: string, id: string): Finding | undefined {
    return this.getFindings(project).find((f) => f.id === id);
  }

  // Applies `change` to the named findings and rewrites only their lines.
  private updateFindings(project: string, ids: string[], change: (f: Finding, meta: Meta) => void): void {
    const path = this.findingsPath(project);
    withLock(path, () => {
      const content = readText(path);
      if (content === undefined) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
      const parsed = parseFindings(project, content, this.today());
      const l = splitLines(content);
      for (const id of ids) {
        const p = parsed.find((x) => x.finding.id === id);
        if (!p) throw new VerdigrisError('NOT_FOUND', `finding ${id} not found in ${project}`);
      }
      for (const id of ids) {
        const p = parsed.find((x) => x.finding.id === id)!;
        change(p.finding, p.meta);
        const underDate = this.lineHasDateHeading(l.lines, p.line);
        l.lines[p.line] = formatFindingLine(p.finding, p.meta, !underDate);
      }
      const next = joinLines(l);
      // Skip no-op rewrites so repeated calls leave the file and index alone.
      if (next !== content) writeFileAtomic(path, next);
    });
  }

  private lineHasDateHeading(lines: string[], at: number): boolean {
    for (let i = at - 1; i >= 0; i--) {
      if (lines[i]!.startsWith('#')) return DATE_HEADING.test(lines[i]!);
    }
    return false;
  }

  supersede(project: string, id: string, byId: string): void {
    if (id === byId) throw new VerdigrisError('INVALID', 'a finding cannot supersede itself');
    if (!this.getFinding(project, byId)) throw new VerdigrisError('NOT_FOUND', `finding ${byId} not found in ${project}`);
    this.updateFindings(project, [id], (f, meta) => {
      f.status = 'superseded';
      f.supersededBy = byId;
      meta.delete('contradicts');
    });
  }

  retract(project: string, id: string, reason: string): void {
    const r = cleanText(reason);
    this.updateFindings(project, [id], (f) => {
      f.status = 'retracted';
      f.reason = r;
    });
  }

  // Both sides are marked: the conflict stays open until one is superseded or retracted.
  contradict(project: string, id: string, otherId: string, reason: string): void {
    if (id === otherId) throw new VerdigrisError('INVALID', 'a finding cannot contradict itself');
    const r = cleanText(reason);
    this.updateFindings(project, [id, otherId], (f, meta) => {
      if (f.status === 'superseded' || f.status === 'retracted') return;
      f.status = 'contradicted';
      f.reason = r;
      const others = new Set((meta.get('contradicts') ?? '').split(',').filter(Boolean));
      others.add(f.id === id ? otherId : id);
      meta.set('contradicts', [...others].sort().join(','));
    });
  }

  // ---- tasks ----

  private tasksPath(project: string): string {
    return join(this.projectDir(project), TASKS_FILE);
  }

  addTask(project: string, text: string): Task {
    const clean = cleanText(text);
    this.ensureProject(project);
    const path = this.tasksPath(project);
    return withLock(path, () => {
      const content = readText(path) ?? `# ${project} tasks\n`;
      const existing = parseTasks(project, content, this.today());
      const task: Task = {
        id: newId('t', new Set(existing.map((p) => p.task.id))),
        project,
        text: clean,
        done: false,
        created: this.today(),
      };
      const l = splitLines(content);
      const last = existing.length ? existing[existing.length - 1]!.line : -1;
      if (last >= 0) {
        l.lines.splice(last + 1, 0, formatTaskLine(task, new Map()));
      } else {
        while (l.lines.length && !l.lines[l.lines.length - 1]!.trim()) l.lines.pop();
        if (l.lines.length) l.lines.push('');
        l.lines.push(formatTaskLine(task, new Map()), '');
      }
      writeFileAtomic(path, joinLines(l));
      return task;
    });
  }

  completeTask(project: string, id: string): void {
    const path = this.tasksPath(project);
    withLock(path, () => {
      const content = readText(path);
      if (content === undefined) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
      const p = parseTasks(project, content, this.today()).find((x) => x.task.id === id);
      if (!p) throw new VerdigrisError('NOT_FOUND', `task ${id} not found in ${project}`);
      if (p.task.done) return;
      p.task.done = true;
      p.meta.set('done', this.today());
      const l = splitLines(content);
      l.lines[p.line] = formatTaskLine(p.task, p.meta);
      writeFileAtomic(path, joinLines(l));
    });
  }

  getTasks(project: string): Task[] {
    const content = readText(this.tasksPath(project));
    if (content === undefined) return [];
    return parseTasks(project, content, this.today()).map((p) => p.task);
  }

  // ---- sessions ----

  private sessionsDir(): string { return join(this.root, SESSIONS_DIR); }

  listSessions(): SessionRecord[] {
    let names: string[];
    try { names = readdirSync(this.sessionsDir()); } catch { return []; }
    const out: SessionRecord[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      try {
        const r = JSON.parse(readFileSync(join(this.sessionsDir(), n), 'utf8')) as SessionRecord;
        if (r && typeof r.id === 'string' && typeof r.started === 'string') out.push(r);
      } catch { /* skip unreadable */ }
    }
    // Newest first; id breaks ties so the order never depends on readdir.
    return out.sort((a, b) =>
      (b.ended ?? b.started).localeCompare(a.ended ?? a.started) || b.id.localeCompare(a.id));
  }

  // Most recent ended session with a summary. Read-only.
  lastSession(project?: string): SessionRecord | undefined {
    return this.listSessions().find((s) => s.ended && s.summary && (!project || s.project === project));
  }

  startSession(project?: string): { session: SessionRecord; prior?: SessionRecord } {
    if (project !== undefined) checkProject(project);
    this.ensureRoot();
    const prior = this.lastSession(project);
    const taken = new Set(this.listSessions().map((s) => s.id));
    const session: SessionRecord = { id: newId('s', taken), started: this.now().toISOString() };
    if (project) session.project = project;
    writeFileAtomic(join(this.sessionsDir(), `${session.id}.json`), `${JSON.stringify(session, null, 2)}\n`);
    return prior ? { session, prior } : { session };
  }

  endSession(id: string, summary: string): void {
    if (!/^s[0-9a-f]{8}$/.test(id)) throw new VerdigrisError('INVALID', `invalid session id: ${id}`);
    const path = join(this.sessionsDir(), `${id}.json`);
    withLock(path, () => {
      const raw = readText(path);
      if (raw === undefined) throw new VerdigrisError('NOT_FOUND', `session ${id} not found`);
      const rec = JSON.parse(raw) as SessionRecord;
      rec.ended = this.now().toISOString();
      rec.summary = summary.trim();
      writeFileAtomic(path, `${JSON.stringify(rec, null, 2)}\n`);
    });
  }

  // ---- index ----

  private openDb(): DatabaseSync {
    if (this.db) return this.db;
    this.ensureRoot();
    const path = join(this.root, INDEX_FILE);
    const open = () => {
      const db = new DatabaseSync(path);
      db.exec('PRAGMA busy_timeout = 2000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
      const v = db.prepare("SELECT v FROM meta WHERE k = 'schema'").get() as { v: string } | undefined;
      if (v?.v !== SCHEMA_VERSION) {
        db.exec('DROP TABLE IF EXISTS entries');
        db.exec('DELETE FROM meta');
        db.exec(`CREATE VIRTUAL TABLE entries USING fts5(
          body, project UNINDEXED, kind UNINDEXED, id UNINDEXED, type UNINDEXED,
          status UNINDEXED, created UNINDEXED, tokenize = 'porter unicode61')`);
        db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?)").run(SCHEMA_VERSION);
      }
      return db;
    };
    try {
      this.db = open();
    } catch {
      // The index is disposable; start over if it is unreadable.
      for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(path + suffix); } catch { /* ignore */ } }
      this.db = open();
    }
    return this.db;
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  // Cheap per-project fingerprint of the source files; inode catches atomic renames.
  private signatures(): Map<string, string> {
    const out = new Map<string, string>();
    for (const p of this.listProjects()) {
      let sig = '';
      for (const f of [SUMMARY_FILE, FINDINGS_FILE, TASKS_FILE]) {
        try {
          const st = statSync(join(this.root, p, f));
          sig += `${f}:${st.ino}:${st.size}:${st.mtimeMs};`;
        } catch { /* missing file */ }
      }
      out.set(p, sig);
    }
    return out;
  }

  private projectRows(project: string): IndexRow[] {
    const rows: IndexRow[] = [];
    const summary = readText(join(this.root, project, SUMMARY_FILE));
    if (summary?.trim()) {
      rows.push({ body: summary, project, kind: 'doc', id: `${project}/${SUMMARY_FILE}`, type: '', status: '', created: '' });
    }
    for (const f of this.getFindings(project)) {
      rows.push({ body: f.text, project, kind: 'finding', id: f.id, type: f.type ?? '', status: f.status, created: f.created });
    }
    for (const t of this.getTasks(project)) {
      if (t.done) continue;
      rows.push({ body: t.text, project, kind: 'task', id: t.id, type: '', status: '', created: t.created });
    }
    return rows;
  }

  // Re-indexes only projects whose files changed since the last refresh (all of them when full).
  private refresh(db: DatabaseSync, full: boolean): void {
    const current = this.signatures();
    const stored = new Map(
      (db.prepare("SELECT k, v FROM meta WHERE k LIKE 'sig:%'").all() as unknown as { k: string; v: string }[])
        .map((r) => [r.k.slice(4), r.v]),
    );
    const changed = [...current].filter(([p, sig]) => full || stored.get(p) !== sig).map(([p]) => p);
    const removed = [...stored.keys()].filter((p) => !current.has(p));
    if (!changed.length && !removed.length && !full) return;

    db.exec('BEGIN IMMEDIATE');
    try {
      const delRows = db.prepare('DELETE FROM entries WHERE project = ?');
      const delSig = db.prepare('DELETE FROM meta WHERE k = ?');
      const setSig = db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)');
      const ins = db.prepare('INSERT INTO entries (body, project, kind, id, type, status, created) VALUES (?, ?, ?, ?, ?, ?, ?)');
      if (full) {
        db.exec('DELETE FROM entries');
        db.exec("DELETE FROM meta WHERE k LIKE 'sig:%'");
      }
      for (const p of removed) { delRows.run(p); delSig.run(`sig:${p}`); }
      for (const p of changed) {
        if (!full) delRows.run(p);
        for (const r of this.projectRows(p)) ins.run(r.body, r.project, r.kind, r.id, r.type, r.status, r.created);
        setSig.run(`sig:${p}`, current.get(p)!);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  private freshDb(): DatabaseSync {
    const db = this.openDb();
    this.refresh(db, false);
    return db;
  }

  reindex(): void {
    this.refresh(this.openDb(), true);
  }

  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    const match = sanitizeQuery(query);
    if (!match) return [];
    if (!existsSync(this.root)) return [];
    if (opts.project !== undefined) checkProject(opts.project);
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 200));
    const db = this.freshDb();

    const where = ['entries MATCH ?'];
    const args: (string | number)[] = [match];
    if (opts.project) { where.push('project = ?'); args.push(opts.project); }
    if (opts.type) { where.push("kind = 'finding' AND type = ?"); args.push(opts.type); }
    if (opts.status) { where.push("kind = 'finding' AND status = ?"); args.push(opts.status); }
    else if (!opts.includeHistory) where.push("status NOT IN ('superseded', 'retracted')");
    args.push(Math.max(50, limit * 5));

    const rows = db.prepare(
      `SELECT id, project, kind, type, status, created, body,
              snippet(entries, 0, '', '', '…', 24) AS snip, bm25(entries) AS rank
       FROM entries WHERE ${where.join(' AND ')} ORDER BY rank LIMIT ?`,
    ).all(...args) as unknown as (IndexRow & { snip: string; rank: number })[];

    const now = this.now();
    const hits = rows.map((r): SearchHit => {
      const type = (r.type || undefined) as FindingType | undefined;
      let score = Math.max(-r.rank, 1e-6);
      if (r.kind === 'finding') {
        score *= decayFactor(type, r.created, now);
        if (r.status === 'contradicted') score *= 0.5;
      }
      const hit: SearchHit = {
        id: r.id,
        project: r.project,
        kind: r.kind,
        snippet: r.body.length <= 300 ? r.body.trim() : r.snip.replace(/\s+/g, ' ').trim(),
        score,
      };
      if (type) hit.type = type;
      if (r.created) hit.created = r.created;
      return hit;
    });
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}

export function openStore(root?: string, opts?: OpenStoreOptions): VerdigrisStore {
  return new VerdigrisStore(root, opts);
}
