// Markdown-backed store with a rebuildable SQLite FTS5 index.
//
// Everything lives in this one module on purpose: tests and the CLI run the
// .ts sources directly under --experimental-strip-types, which cannot resolve
// relative '.js' specifiers to '.ts' files. Only type imports cross files.

import {
  accessSync, chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Finding, FindingStatus, FindingType, Graph, GraphEdge, GraphNode, SearchHit, SearchOptions, SessionRecord, Store, Task,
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

export const MAX_TEXT = 8000;

function checkLength(text: string, what: string): void {
  if (text.length > MAX_TEXT) {
    throw new VerdigrisError('INVALID', `${what} is ${text.length} characters, the limit is ${MAX_TEXT}`);
  }
}

// Single line, and nothing that could close our metadata comment early.
function cleanText(text: string, what = 'text'): string {
  const t = text.replace(/\s+/g, ' ').replace(/<!--/g, '<! --').replace(/-->/g, '-- >').trim();
  if (!t) throw new VerdigrisError('INVALID', `${what} is empty`);
  checkLength(t, what);
  return t;
}

// realpath of `p`, or of its nearest existing ancestor with the missing tail appended.
function realOrNearest(p: string): string {
  const tail: string[] = [];
  let cur = p;
  for (;;) {
    try {
      return join(realpathSync(cur), ...tail.reverse());
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
      const parent = dirname(cur);
      if (parent === cur) return p;
      tail.push(basename(cur));
      cur = parent;
    }
  }
}

export function writeFileAtomic(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true });
  let mode: number | undefined;
  try { mode = statSync(path).mode & 0o7777; } catch { /* new file */ }
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, data);
    if (mode !== undefined) chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const HOST = hostname();

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// A lock can be taken over only when its owner is provably gone: a dead pid on
// this host, or no sign of life for a long time from another host or a crash
// between creating the file and writing the token.
function lockIsStale(content: string, ageMs: number): boolean {
  const m = /^(.*):(\d+):([0-9a-f]+)$/.exec(content.trim());
  if (!m) return ageMs > 10_000;
  if (m[1] === HOST) return !pidAlive(Number(m[2]));
  return ageMs > 60_000;
}

export interface LockOptions { timeoutMs?: number }

// Cross-process mutex around read-modify-write of one file. The lock file holds
// an owner token; only the owner removes it.
export function withLock<T>(path: string, fn: () => T, opts: LockOptions = {}): T {
  const lock = `${path}.lock`;
  const token = `${HOST}:${process.pid}:${randomBytes(6).toString('hex')}`;
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + (opts.timeoutMs ?? 3000);
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');
      try { writeSync(fd, token); } finally { closeSync(fd); }
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        const held = readFileSync(lock, 'utf8');
        if (lockIsStale(held, Date.now() - statSync(lock).mtimeMs)) {
          // Re-read right before removing so a lock that changed hands is left alone.
          if (readFileSync(lock, 'utf8') === held) unlinkSync(lock);
          continue;
        }
      } catch { continue; }
      if (Date.now() > deadline) throw new VerdigrisError('LOCKED', `${basename(path)} is locked by another writer, try again`);
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    try { if (readFileSync(lock, 'utf8') === token) unlinkSync(lock); } catch { /* gone */ }
  }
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

// Text that begins with '[' or '\\' is stored with a leading backslash so a
// literal "[decision] ..." is never read back as a type tag.
function escapeLead(text: string): string {
  return /^[[\\]/.test(text) ? `\\${text}` : text;
}

function unescapeLead(text: string): string {
  return text.startsWith('\\') ? text.slice(1) : text;
}

// Ids for lines written by hand: content plus occurrence index among all lines
// with the same text (identified or not), so pinning one line's id never shifts
// another's. A clash with an explicit id moves to the next free slot.
class DerivedIds {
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
  return `- ${tag}${escapeLead(f.text)} <!-- ${formatMeta(m, FINDING_META_ORDER)} -->`;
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

// ---------- graph ----------

export const GRAPH_MAX_NODES = 2000;
export const GRAPH_MAX_TERMS = 60;

// Words too common to link findings meaningfully. Terms are 4+ characters,
// so shorter words need not be listed.
const GRAPH_STOP_WORDS = new Set(`
  able about above across actually after again against ahead almost alone along already also
  although always among another anyone anything anyway anywhere around aside away back based
  basically became because become becomes been before behind being below best better between
  beyond both bring brings came cannot case cases certain certainly change changed changes clear
  clearly come comes coming could currently daily does doing done down during each easily easy
  either else elsewhere enough entire especially even ever every everyone everything exactly
  example except fact fairly falls far fast feel few fine first fixed followed following follows
  found from full fully further gave gets getting give given gives giving goes going gone good
  great half happen happens hard have having here however huge idea ideas instead into itself just
  keep keeps kept kind know known large last later least less like likely little long longer look
  looks lots made main mainly make makes making many maybe mean means might more most mostly much
  must near nearly need needed needs never next nice none normally note noted nothing often okay
  once only onto other others otherwise ours over overall part perhaps place point possible
  pretty probably proper properly quite rather real really right same seem seems seen sense
  several should show shows side simple simply since small some someone something sometimes
  somewhere soon sort still such sure take taken takes than that their them then there therefore
  these they thing things think this those though thought through thus time times together took
  toward towards tried tries truly turn turns twice under unless until upon used useful uses
  using usual usually various very want wants well went were what whatever when whenever where
  whether which while whole whom whose wide will wish with within without work works would wrong
  year years your yours
`.trim().split(/\s+/));

export function graphTerms(text: string): Set<string> {
  const out = new Set<string>();
  for (const [w] of text.toLowerCase().matchAll(/[\p{L}\p{N}_]{4,}/gu)) {
    if (/^[\p{N}_]+$/u.test(w) || GRAPH_STOP_WORDS.has(w)) continue;
    out.add(w);
  }
  return out;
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
  private memoryIndex = false;
  private readonly now: () => Date;

  constructor(root?: string, opts: OpenStoreOptions = {}) {
    this.root = resolve(root ?? process.env.VERDIGRIS_HOME ?? join(homedir(), '.verdigris'));
    this.now = opts.now ?? (() => new Date());
  }

  private today(): string { return isoDate(this.now()); }

  // Every path the store reads or writes goes through here: after resolving
  // symlinks it must still lie inside the (resolved) store root.
  private inStore(path: string): string {
    const rel = relative(realOrNearest(this.root), realOrNearest(path));
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new VerdigrisError('INVALID', `${relative(this.root, path) || basename(path)} resolves outside the store`);
    }
    return path;
  }

  private projectDir(project: string): string {
    checkProject(project);
    return this.inStore(join(this.root, project));
  }

  private projectFile(project: string, file: string): string {
    return this.inStore(join(this.projectDir(project), file));
  }

  private writable(): boolean {
    try { accessSync(this.root, constants.W_OK); return true; } catch { return false; }
  }

  private ensureRoot(): void {
    mkdirSync(this.root, { recursive: true });
    const gi = this.inStore(join(this.root, '.gitignore'));
    const missingFrom = (cur: string) => {
      const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()));
      return STORE_GITIGNORE_LINES.filter((l) => !have.has(l));
    };
    if (!missingFrom(readText(gi) ?? '').length) return;
    withLock(gi, () => {
      const cur = readText(gi) ?? '';
      const missing = missingFrom(cur);
      if (!missing.length) return;
      const nl = cur && !cur.endsWith('\n') ? '\n' : '';
      writeFileAtomic(gi, `${cur}${nl}${missing.join('\n')}\n`);
    });
  }

  // Creates the directory only; files are created under their own lock by the writer.
  private ensureProjectDir(project: string): string {
    const dir = this.projectDir(project);
    this.ensureRoot();
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private createIfMissing(path: string, content: string): void {
    withLock(path, () => { if (!existsSync(path)) writeFileAtomic(path, content); });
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
    if (summary !== undefined) checkLength(summary, 'summary');
    this.ensureProjectDir(name);
    this.createIfMissing(this.findingsPath(name), `# ${name} findings\n`);
    this.createIfMissing(this.tasksPath(name), `# ${name} tasks\n`);
    const s = this.projectFile(name, SUMMARY_FILE);
    if (summary === undefined) this.createIfMissing(s, `# ${name}\n`);
    else withLock(s, () => writeFileAtomic(s, summary.endsWith('\n') ? summary : `${summary}\n`));
  }

  getSummary(project: string): string | undefined {
    return readText(this.projectFile(project, SUMMARY_FILE));
  }

  // ---- findings ----

  private findingsPath(project: string): string {
    return this.projectFile(project, FINDINGS_FILE);
  }

  addFinding(project: string, text: string, opts: { type?: FindingType; source?: string } = {}): Finding {
    if (opts.type && !FINDING_TYPES.includes(opts.type)) throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    const clean = cleanText(text);
    const source = opts.source ? opts.source.replace(/\s+/g, '-').slice(0, 100) : undefined;
    this.ensureProjectDir(project);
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
    // Checked before locking: taking the lock would create the project directory.
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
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

  // Changes text and/or type; id, date and lifecycle metadata stay as they are.
  // type: null removes the tag.
  updateFinding(project: string, id: string, patch: { text?: string; type?: FindingType | null }): Finding {
    if (patch.type !== undefined && patch.type !== null && !FINDING_TYPES.includes(patch.type)) {
      throw new VerdigrisError('INVALID', `unknown finding type: ${String(patch.type)}`);
    }
    const text = patch.text === undefined ? undefined : cleanText(patch.text);
    let updated: Finding | undefined;
    this.updateFindings(project, [id], (f) => {
      if (text !== undefined) f.text = text;
      if (patch.type === null) delete f.type;
      else if (patch.type !== undefined) f.type = patch.type;
      updated = { ...f };
    });
    return updated!;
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
    const r = cleanText(reason, 'reason');
    this.updateFindings(project, [id], (f) => {
      f.status = 'retracted';
      f.reason = r;
    });
  }

  // Both sides are marked: the conflict stays open until one is superseded or retracted.
  contradict(project: string, id: string, otherId: string, reason: string): void {
    if (id === otherId) throw new VerdigrisError('INVALID', 'a finding cannot contradict itself');
    const r = cleanText(reason, 'reason');
    this.updateFindings(project, [id, otherId], (f, meta) => {
      if (f.status === 'superseded' || f.status === 'retracted') return;
      f.status = 'contradicted';
      f.reason = r;
      const others = new Set((meta.get('contradicts') ?? '').split(',').filter(Boolean));
      others.add(f.id === id ? otherId : id);
      meta.set('contradicts', [...others].sort().join(','));
    });
  }

  // ---- graph ----

  // Node ids: 'project:<name>', the finding id itself, 'term:<word>'.
  // When more than GRAPH_MAX_NODES nodes would result, the oldest findings are
  // dropped and the result carries truncated: true.
  graph(): Graph {
    const projects = this.listProjects();
    interface Item { p: ParsedFinding; order: number }
    const items: Item[] = [];
    for (const project of projects) {
      let parsed: ParsedFinding[];
      try {
        const content = readText(this.findingsPath(project));
        parsed = content === undefined ? [] : parseFindings(project, content, this.today());
      } catch { continue; }
      for (const p of parsed) items.push({ p, order: items.length });
    }
    // Newest first; later lines in the file win ties.
    items.sort((a, b) => b.p.finding.created.localeCompare(a.p.finding.created) || b.order - a.order);
    const budget = Math.max(0, GRAPH_MAX_NODES - projects.length - GRAPH_MAX_TERMS);
    const kept = items.slice(0, budget).map((i) => i.p);
    const truncated = kept.length < items.length;

    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    const perProject = new Map<string, number>();
    for (const { finding: f } of kept) perProject.set(f.project, (perProject.get(f.project) ?? 0) + 1);
    for (const name of projects) {
      nodes.push({ id: `project:${name}`, kind: 'project', label: name, project: name, weight: perProject.get(name) ?? 0 });
    }

    const byId = new Map<string, Finding>();
    for (const { finding: f } of kept) {
      byId.set(f.id, f);
      const node: GraphNode = { id: f.id, kind: 'finding', label: f.text.length > 200 ? `${f.text.slice(0, 199)}…` : f.text, project: f.project, status: f.status };
      if (f.type) node.type = f.type;
      nodes.push(node);
      edges.push({ source: f.id, target: `project:${f.project}`, kind: 'in' });
    }

    const pairs = new Set<string>();
    for (const { finding: f, meta } of kept) {
      if (f.supersededBy && byId.has(f.supersededBy)) {
        edges.push({ source: f.supersededBy, target: f.id, kind: 'supersedes' });
      }
      for (const other of (meta.get('contradicts') ?? '').split(',').filter(Boolean)) {
        if (!byId.has(other) || other === f.id) continue;
        const key = [f.id, other].sort().join(' ');
        if (pairs.has(key)) continue;
        pairs.add(key);
        edges.push({ source: f.id, target: other, kind: 'contradicts' });
      }
    }

    // Terms shared by findings of at least two projects, weighted by finding count.
    const termsOf = new Map<string, Set<string>>();
    const termProjects = new Map<string, Set<string>>();
    const termCount = new Map<string, number>();
    for (const { finding: f } of kept) {
      const terms = graphTerms(f.text);
      termsOf.set(f.id, terms);
      for (const t of terms) {
        let ps = termProjects.get(t);
        if (!ps) termProjects.set(t, (ps = new Set()));
        ps.add(f.project);
        termCount.set(t, (termCount.get(t) ?? 0) + 1);
      }
    }
    // Strength = findings using the term x projects it spans, so a topic shared
    // widely outranks one repeated inside a single project. Weight carries it.
    const strength = (t: string) => termCount.get(t)! * termProjects.get(t)!.size;
    const top = [...termProjects]
      .filter(([, ps]) => ps.size >= 2)
      .map(([t]) => t)
      .sort((a, b) => strength(b) - strength(a) || termCount.get(b)! - termCount.get(a)! || a.localeCompare(b))
      .slice(0, GRAPH_MAX_TERMS);
    const chosen = new Set(top);
    for (const t of top) nodes.push({ id: `term:${t}`, kind: 'term', label: t, weight: strength(t) });
    for (const { finding: f } of kept) {
      for (const t of termsOf.get(f.id)!) {
        if (chosen.has(t)) edges.push({ source: f.id, target: `term:${t}`, kind: 'shares' });
      }
    }

    return truncated ? { nodes, edges, truncated: true } : { nodes, edges };
  }

  // ---- tasks ----

  private tasksPath(project: string): string {
    return this.projectFile(project, TASKS_FILE);
  }

  addTask(project: string, text: string): Task {
    const clean = cleanText(text);
    this.ensureProjectDir(project);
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
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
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

  private sessionsDir(): string { return this.inStore(join(this.root, SESSIONS_DIR)); }

  private sessionFile(id: string): string {
    return this.inStore(join(this.sessionsDir(), `${id}.json`));
  }

  listSessions(): SessionRecord[] {
    let names: string[];
    try { names = readdirSync(this.sessionsDir()); } catch { return []; }
    const out: SessionRecord[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      try {
        const r = JSON.parse(readFileSync(this.inStore(join(this.sessionsDir(), n)), 'utf8')) as SessionRecord;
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
    writeFileAtomic(this.sessionFile(session.id), `${JSON.stringify(session, null, 2)}\n`);
    return prior ? { session, prior } : { session };
  }

  endSession(id: string, summary: string): void {
    if (!/^s[0-9a-f]{8}$/.test(id)) throw new VerdigrisError('INVALID', `invalid session id: ${id}`);
    checkLength(summary, 'summary');
    const path = this.sessionFile(id);
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `session ${id} not found`);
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

  private static createSchema(db: DatabaseSync): void {
    db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    const v = db.prepare("SELECT v FROM meta WHERE k = 'schema'").get() as { v: string } | undefined;
    if (v?.v === SCHEMA_VERSION) return;
    db.exec('DROP TABLE IF EXISTS entries');
    db.exec('DELETE FROM meta');
    db.exec(`CREATE VIRTUAL TABLE entries USING fts5(
      body, project UNINDEXED, kind UNINDEXED, id UNINDEXED, type UNINDEXED,
      status UNINDEXED, created UNINDEXED, tokenize = 'porter unicode61')`);
    db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?)").run(SCHEMA_VERSION);
  }

  private openFileDb(): DatabaseSync {
    const path = this.inStore(join(this.root, INDEX_FILE));
    const open = () => {
      const db = new DatabaseSync(path);
      try {
        db.exec('PRAGMA busy_timeout = 2000');
        db.exec('PRAGMA journal_mode = WAL');
        VerdigrisStore.createSchema(db);
        return db;
      } catch (e) {
        db.close();
        throw e;
      }
    };
    try {
      return open();
    } catch {
      // The index is disposable; start over if it is unreadable.
      for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(path + suffix); } catch { /* ignore */ } }
      return open();
    }
  }

  private openMemoryDb(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    VerdigrisStore.createSchema(db);
    return db;
  }

  // On a store we cannot write to, nothing is written: the index lives in memory
  // for this process and is built from the markdown on first use.
  private openDb(): DatabaseSync {
    if (this.db) return this.db;
    if (this.writable()) {
      try { this.ensureRoot(); } catch { /* .gitignore is a convenience */ }
      try {
        this.db = this.openFileDb();
        this.memoryIndex = false;
        return this.db;
      } catch { /* fall back below */ }
    }
    this.db = this.openMemoryDb();
    this.memoryIndex = true;
    return this.db;
  }

  /** True when the index could not be stored on disk and is held in memory. */
  get indexInMemory(): boolean { return this.memoryIndex; }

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
    let summary: string | undefined;
    let findings: Finding[];
    let tasks: Task[];
    try {
      summary = this.getSummary(project);
      findings = this.getFindings(project);
      tasks = this.getTasks(project);
    } catch {
      return rows; // unreadable or escapes the store: leave it out of the index
    }
    if (summary?.trim()) {
      rows.push({ body: summary, project, kind: 'doc', id: `${project}/${SUMMARY_FILE}`, type: '', status: '', created: '' });
    }
    for (const f of findings) {
      rows.push({ body: f.text, project, kind: 'finding', id: f.id, type: f.type ?? '', status: f.status, created: f.created });
    }
    for (const t of tasks) {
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
      try { db.exec('ROLLBACK'); } catch { /* nothing to roll back */ }
      throw e;
    }
  }

  // Refreshes the index; if the on-disk copy refuses writes, switches to memory.
  private freshDb(full = false): DatabaseSync {
    const db = this.openDb();
    try {
      this.refresh(db, full);
      return db;
    } catch (e) {
      if (this.memoryIndex) throw e;
      this.close();
      this.db = this.openMemoryDb();
      this.memoryIndex = true;
      this.refresh(this.db, true);
      return this.db;
    }
  }

  reindex(): void {
    this.freshDb(true);
  }

  // Scores are in (0, 1]. Text relevance (bm25) is divided by the best relevance
  // among the matches for this query, so it is 1 for the strongest match whatever
  // the size or make-up of the store. It is then multiplied by the age decay
  // (findings only, 0.05..1) and by 0.5 for contradicted findings. The most
  // relevant hit therefore scores exactly its own weight: 1 for docs, tasks and
  // fresh or never-decaying findings, as low as 0.025 for an old contradicted one.
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    if (opts.project !== undefined) checkProject(opts.project);
    if (opts.type !== undefined && !FINDING_TYPES.includes(opts.type)) {
      throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    }
    const match = sanitizeQuery(query);
    if (!match) return [];
    if (!existsSync(this.root)) return [];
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
    if (!rows.length) return [];

    // bm25 is negative, lower is better. A term found in half the rows or more
    // gets a near-zero weight, so only the ratio to the best match is meaningful.
    const relevance = (r: { rank: number }) => Math.max(-r.rank, 1e-12);
    const best = Math.max(...rows.map(relevance));
    const now = this.now();
    const hits = rows.map((r): SearchHit => {
      const type = (r.type || undefined) as FindingType | undefined;
      let score = Math.min(1, relevance(r) / best);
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
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return hits.slice(0, limit);
  }
}

export function openStore(root?: string, opts?: OpenStoreOptions): VerdigrisStore {
  return new VerdigrisStore(root, opts);
}
