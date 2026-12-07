// Markdown-backed store with a rebuildable SQLite FTS5 index.
//
// Sources import each other with '.ts' specifiers so tests can run them directly
// under --experimental-strip-types; tsc rewrites them to '.js' when it builds.

import {
  accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Finding, FindingStatus, FindingType, Graph, GraphEdge, GraphNode, SearchHit, SearchOptions, SessionRecord, Store, Task,
} from './types.ts';

import { expandQuery, spelledOut, StemIndex, type Lexicon } from './expand.ts';
import {
  checkLength, checkProject, cleanText, DATE_PATTERN, FINDING_STATUSES, FINDING_TYPES, ID_PATTERN, isoDate, newId,
  validProjectName, VerdigrisError,
} from './validate.ts';
import {
  ARCHIVE_DIR, CONFIG_FILE, FINDINGS_FILE, INDEX_FILE, SESSIONS_DIR, STORE_GITIGNORE_LINES, SUMMARY_FILE, TASKS_FILE, TRASH_DIR,
} from './layout.ts';
import { joinLines, readText, realOrNearest, splitLines, withLock, writeFileAtomic, type Lines } from './files.ts';
import {
  DATE_HEADING, formatFindingLine, formatTaskLine, insertUnderDate, parseFindings, parseTasks,
  type Meta, type ParsedFinding, type ParsedTask,
} from './format.ts';
import { decayFactor, matchTerm, queryWords, SEARCH_TEXT_WEIGHT, variantTerm } from './scoring.ts';
import { GRAPH_MAX_NODES, GRAPH_MAX_TERMS, graphTerms } from './graph.ts';
import { CONFIG_KEYS, configPut, DEFAULT_CONFIG, normaliseConfig, parseConfigValue, type StoreConfig } from './config.ts';
import type {
  FindingHistory, ImportResult, MaintenancePlan, ProjectExport, ReviewItem, StoreStats, TrashEntry, TrashRecord,
} from './records.ts';

// The store's public surface was once this one file; these keep every name importable from here.
export { FINDING_STATUSES, FINDING_TYPES, isoDate, MAX_TEXT, newId, validProjectName, VerdigrisError } from './validate.ts';
export { STORE_GITIGNORE_LINES } from './layout.ts';
export { withLock, writeFileAtomic, type LockOptions } from './files.ts';
export { duplicateIds, formatMeta, parseFindings, parseMeta, parseTasks } from './format.ts';
export { decayFactor, queryWords, sanitizeQuery } from './scoring.ts';
export { GRAPH_MAX_NODES, GRAPH_MAX_TERMS, graphTerms } from './graph.ts';
export { CONFIG_KEYS, DEFAULT_CONFIG, parseConfigValue, type StoreConfig } from './config.ts';
export type { FindingHistory, ImportResult, MaintenancePlan, ProjectExport, ReviewItem, StoreStats, TrashEntry } from './records.ts';

const SCHEMA_VERSION = '3';

// ---------- store ----------

export interface OpenStoreOptions { now?: () => Date }

interface IndexRow {
  body: string; project: string; kind: SearchHit['kind']; id: string;
  type: string; status: string; created: string; pinned: string;
}

export class VerdigrisStore implements Store {
  readonly root: string;
  private db: DatabaseSync | undefined;
  private memoryIndex = false;
  private indexGeneration = 0;
  private stemCache?: { generation: number; stems: StemIndex };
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

  // A confidence below the configured reviewBelow, or review: true, puts the
  // finding in the review queue.
  addFinding(project: string, text: string, opts: { type?: FindingType; source?: string; confidence?: number; review?: boolean } = {}): Finding {
    if (opts.type && !FINDING_TYPES.includes(opts.type)) throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    const c = opts.confidence;
    if (c !== undefined && !(typeof c === 'number' && c >= 0 && c <= 1)) throw new VerdigrisError('INVALID', 'confidence must be a number from 0 to 1');
    let review = opts.review === true;
    if (c !== undefined && !review) {
      let floor = DEFAULT_CONFIG.reviewBelow;
      try { floor = this.config().reviewBelow; } catch { /* a broken config keeps the default */ }
      review = c < floor;
    }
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
      if (review) finding.review = true;
      if (c !== undefined) finding.confidence = Math.round(c * 1000) / 1000;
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
    this.requireProject(project);
    if (!this.getFinding(project, byId)) throw new VerdigrisError('NOT_FOUND', `finding ${byId} not found in ${project}`);
    this.updateFindings(project, [id], (f, meta) => {
      f.status = 'superseded';
      f.supersededBy = byId;
      delete f.contradicts;
      meta.delete('contradicts');
      meta.set('changed', this.today());
    });
  }

  retract(project: string, id: string, reason: string): void {
    const r = cleanText(reason, 'reason');
    this.updateFindings(project, [id], (f, meta) => {
      f.status = 'retracted';
      f.reason = r;
      meta.set('changed', this.today());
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
      f.contradicts = [...others].sort();
      meta.set('contradicts', f.contradicts.join(','));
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

  // ---- projects ----

  private hasProject(name: string): boolean {
    checkProject(name);
    try { return statSync(this.projectDir(name)).isDirectory(); } catch { return false; }
  }

  private requireProject(name: string): void {
    if (!this.hasProject(name)) throw new VerdigrisError('NOT_FOUND', `project not found: ${name}`);
  }

  setSummary(project: string, text: string): void {
    checkLength(text, 'summary');
    this.requireProject(project);
    const s = this.projectFile(project, SUMMARY_FILE);
    const body = text.trim() ? text.replace(/\r\n/g, '\n').replace(/\s+$/, '') + '\n' : `# ${project}\n`;
    withLock(s, () => writeFileAtomic(s, body));
  }

  private archiveDir(name?: string): string {
    const dir = join(this.root, ARCHIVE_DIR);
    if (name === undefined) return this.inStore(dir);
    checkProject(name);
    return this.inStore(join(dir, name));
  }

  listArchived(): string[] {
    try {
      return readdirSync(this.archiveDir(), { withFileTypes: true })
        .filter((e) => e.isDirectory() && validProjectName(e.name)).map((e) => e.name).sort();
    } catch { return []; }
  }

  // The first line of each file names the project; keep it in step on rename.
  private retitle(dir: string, from: string, to: string): void {
    for (const [file, head] of [[FINDINGS_FILE, ' findings'], [TASKS_FILE, ' tasks'], [SUMMARY_FILE, '']] as const) {
      const path = this.inStore(join(dir, file));
      const content = readText(path);
      if (content === undefined) continue;
      const l = splitLines(content);
      if (l.lines[0] === `# ${from}${head}`) {
        l.lines[0] = `# ${to}${head}`;
        writeFileAtomic(path, joinLines(l));
      }
    }
  }

  renameProject(from: string, to: string): void {
    this.requireProject(from);
    checkProject(to);
    if (from === to) return;
    if (this.hasProject(to) || existsSync(join(this.root, to))) throw new VerdigrisError('CONFLICT', `a project named ${to} already exists`);
    renameSync(this.projectDir(from), this.projectDir(to));
    this.retitle(this.projectDir(to), from, to);
    for (const rec of this.listSessions()) {
      if (rec.project !== from) continue;
      const path = this.sessionFile(rec.id);
      withLock(path, () => {
        const raw = readText(path);
        if (raw === undefined) return;
        const cur = JSON.parse(raw) as SessionRecord;
        cur.project = to;
        writeFileAtomic(path, `${JSON.stringify(cur, null, 2)}\n`);
      });
    }
  }

  // Archived projects keep their files but leave search, hooks and the viewer.
  archiveProject(name: string): void {
    this.requireProject(name);
    const target = this.archiveDir(name);
    if (existsSync(target)) throw new VerdigrisError('CONFLICT', `an archived project named ${name} already exists`);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(this.projectDir(name), target);
  }

  unarchiveProject(name: string): void {
    const source = this.archiveDir(name);
    if (!existsSync(source)) throw new VerdigrisError('NOT_FOUND', `no archived project named ${name}`);
    if (this.hasProject(name) || existsSync(join(this.root, name))) throw new VerdigrisError('CONFLICT', `a project named ${name} already exists`);
    renameSync(source, this.projectDir(name));
  }

  // Moves the whole project to the trash, from where restoreTrash brings it back.
  deleteProject(name: string): TrashEntry {
    this.requireProject(name);
    const findings = this.getFindings(name).length;
    const entry = this.newTrash('project', name, `${name} (${findings} ${findings === 1 ? 'finding' : 'findings'})`);
    const dir = this.trashPath(entry.id);
    mkdirSync(dir, { recursive: true });
    renameSync(this.projectDir(name), join(dir, 'files'));
    this.writeTrash({ ...entry });
    return entry;
  }

  // ---- findings: pin, review, history, removal ----

  setPinned(project: string, id: string, pinned: boolean): Finding {
    let out: Finding | undefined;
    this.updateFindings(project, [id], (f) => {
      if (pinned) f.pinned = true; else delete f.pinned;
      out = { ...f };
    });
    return out!;
  }

  // Drops this id from the partners' contradiction lists; a partner left with
  // none is active again.
  private releaseContradictions(project: string, id: string): void {
    const partners = this.getFindings(project).filter((f) => f.contradicts?.includes(id)).map((f) => f.id);
    if (!partners.length) return;
    this.updateFindings(project, partners, (f, meta) => {
      const rest = (meta.get('contradicts') ?? '').split(',').filter((x) => x && x !== id);
      if (rest.length) { meta.set('contradicts', rest.join(',')); f.contradicts = rest; return; }
      meta.delete('contradicts');
      delete f.contradicts;
      if (f.status === 'contradicted') { f.status = 'active'; delete f.reason; }
    });
  }

  // Undoes supersede, retract and contradict: the finding is active again.
  reinstate(project: string, id: string): Finding {
    let out: Finding | undefined;
    this.updateFindings(project, [id], (f, meta) => {
      f.status = 'active';
      delete f.supersededBy;
      delete f.reason;
      delete f.contradicts;
      meta.delete('contradicts');
      meta.delete('changed');
      out = { ...f };
    });
    this.releaseContradictions(project, id);
    return out!;
  }

  reviewQueue(project?: string): ReviewItem[] {
    const projects = project === undefined ? this.listProjects() : (this.requireProject(project), [project]);
    const out: ReviewItem[] = [];
    for (const p of projects) {
      const all = this.getFindings(p);
      const byId = new Map(all.map((f) => [f.id, f]));
      for (const f of all) {
        if (f.status === 'superseded' || f.status === 'retracted') continue;
        const reasons: ReviewItem['reasons'] = [];
        if (f.review) reasons.push(f.confidence !== undefined ? 'low-confidence' : 'flagged');
        if (f.status === 'contradicted') reasons.push('contradicted');
        if (!reasons.length) continue;
        const conflicts = (f.contradicts ?? []).map((x) => byId.get(x)).filter((x): x is Finding => !!x);
        out.push({ finding: f, reasons, conflicts });
      }
    }
    return out;
  }

  // approve: keep it. A contradicted finding wins, and the findings it conflicts
  // with are superseded by it. reject: retract it with the reason.
  resolveReview(project: string, id: string, decision: 'approve' | 'reject', reason?: string): Finding {
    this.requireProject(project);
    const f = this.getFinding(project, id);
    if (!f) throw new VerdigrisError('NOT_FOUND', `finding ${id} not found in ${project}`);
    if (decision === 'reject') {
      this.retract(project, id, reason?.trim() || 'Rejected in review');
      this.updateFindings(project, [id], (x, meta) => { delete x.review; delete x.contradicts; meta.delete('contradicts'); });
      this.releaseContradictions(project, id);
      return this.getFinding(project, id)!;
    }
    if (decision !== 'approve') throw new VerdigrisError('INVALID', `unknown review decision: ${String(decision)}`);
    const losers = (f.contradicts ?? []).filter((x) => this.getFinding(project, x));
    this.updateFindings(project, [id], (x, meta) => {
      delete x.review;
      if (x.status === 'contradicted') { x.status = 'active'; delete x.reason; }
      delete x.contradicts;
      meta.delete('contradicts');
    });
    for (const other of losers) {
      const o = this.getFinding(project, other)!;
      if (o.status === 'superseded' || o.status === 'retracted') continue;
      this.supersede(project, other, id);
      this.releaseContradictions(project, other);
    }
    return this.getFinding(project, id)!;
  }

  // Every finding linked to this one through supersede, oldest first, and the
  // findings it is in conflict with.
  findingHistory(project: string, id: string): FindingHistory {
    this.requireProject(project);
    const all = this.getFindings(project);
    const finding = all.find((f) => f.id === id);
    if (!finding) throw new VerdigrisError('NOT_FOUND', `finding ${id} not found in ${project}`);
    const byId = new Map(all.map((f) => [f.id, f]));
    const order = new Map(all.map((f, i) => [f.id, i]));
    const seen = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const cur = byId.get(queue.pop()!)!;
      const next = [cur.supersededBy, ...all.filter((f) => f.supersededBy === cur.id).map((f) => f.id)];
      for (const n of next) if (n && byId.has(n) && !seen.has(n)) { seen.add(n); queue.push(n); }
    }
    const history = [...seen].map((x) => byId.get(x)!)
      .sort((a, b) => a.created.localeCompare(b.created) || order.get(a.id)! - order.get(b.id)!);
    const contradicts = (finding.contradicts ?? []).map((x) => byId.get(x)).filter((x): x is Finding => !!x);
    return { finding, history, contradicts };
  }

  removeFinding(project: string, id: string): TrashEntry {
    const path = this.findingsPath(project);
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
    return withLock(path, () => {
      const content = readText(path) ?? '';
      const p = parseFindings(project, content, this.today()).find((x) => x.finding.id === id);
      if (!p) throw new VerdigrisError('NOT_FOUND', `finding ${id} not found in ${project}`);
      const entry = this.newTrash('finding', project, p.finding.text);
      this.writeTrash({ ...entry, finding: p.finding, meta: [...p.meta].filter(([k]) => k !== 'date') });
      const l = splitLines(content);
      l.lines.splice(p.line, 1);
      writeFileAtomic(path, joinLines(l));
      return entry;
    });
  }

  // ---- tasks: edit, reopen, remove, reorder ----

  private editTasks<T>(project: string, fn: (parsed: ParsedTask[], l: Lines) => T): T {
    const path = this.tasksPath(project);
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `project not found: ${project}`);
    return withLock(path, () => {
      const content = readText(path) ?? '';
      const l = splitLines(content);
      const out = fn(parseTasks(project, content, this.today()), l);
      const next = joinLines(l);
      if (next !== content) writeFileAtomic(path, next);
      return out;
    });
  }

  private findTask(parsed: ParsedTask[], project: string, id: string): ParsedTask {
    const p = parsed.find((x) => x.task.id === id);
    if (!p) throw new VerdigrisError('NOT_FOUND', `task ${id} not found in ${project}`);
    return p;
  }

  updateTask(project: string, id: string, patch: { text?: string; done?: boolean }): Task {
    const text = patch.text === undefined ? undefined : cleanText(patch.text);
    return this.editTasks(project, (parsed, l) => {
      const p = this.findTask(parsed, project, id);
      if (text !== undefined) p.task.text = text;
      if (patch.done === true && !p.task.done) { p.task.done = true; p.meta.set('done', this.today()); }
      if (patch.done === false) { p.task.done = false; p.meta.delete('done'); }
      l.lines[p.line] = formatTaskLine(p.task, p.meta);
      return { ...p.task };
    });
  }

  reopenTask(project: string, id: string): Task {
    return this.updateTask(project, id, { done: false });
  }

  removeTask(project: string, id: string): TrashEntry {
    return this.editTasks(project, (parsed, l) => {
      const p = this.findTask(parsed, project, id);
      const entry = this.newTrash('task', project, p.task.text);
      this.writeTrash({ ...entry, task: p.task, meta: [...p.meta], position: parsed.indexOf(p) });
      l.lines.splice(p.line, 1);
      return entry;
    });
  }

  // Position counts tasks only, from 0; other lines stay where they are.
  moveTask(project: string, id: string, position: number): Task[] {
    if (!Number.isInteger(position) || position < 0) throw new VerdigrisError('INVALID', 'position must be a whole number from 0');
    this.editTasks(project, (parsed, l) => {
      const p = this.findTask(parsed, project, id);
      const line = l.lines[p.line]!;
      const rest = parsed.filter((x) => x !== p);
      const to = Math.min(position, rest.length);
      l.lines.splice(p.line, 1);
      const shift = (n: number) => (n > p.line ? n - 1 : n);
      const at = to < rest.length ? shift(rest[to]!.line) : rest.length ? shift(rest[rest.length - 1]!.line) + 1 : p.line;
      l.lines.splice(at, 0, line);
    });
    return this.getTasks(project);
  }

  // ---- trash ----

  private trashPath(id: string, ext = ''): string {
    if (!/^x[0-9a-f]{8}$/.test(id)) throw new VerdigrisError('INVALID', `invalid trash id: ${id}`);
    return this.inStore(join(this.root, TRASH_DIR, id + ext));
  }

  private newTrash(kind: TrashEntry['kind'], project: string, label: string): TrashEntry {
    this.ensureRoot();
    const taken = new Set(this.listTrash().map((e) => e.id));
    const short = label.length > 120 ? `${label.slice(0, 119)}…` : label;
    return { id: newId('x', taken), kind, project, label: short, removed: this.now().toISOString() };
  }

  private writeTrash(rec: TrashRecord): void {
    writeFileAtomic(this.trashPath(rec.id, '.json'), `${JSON.stringify(rec, null, 2)}\n`);
  }

  private readTrash(id: string): TrashRecord {
    const raw = readText(this.trashPath(id, '.json'));
    if (raw === undefined) throw new VerdigrisError('NOT_FOUND', `nothing in the trash with id ${id}`);
    return JSON.parse(raw) as TrashRecord;
  }

  listTrash(): TrashEntry[] {
    let names: string[];
    try { names = readdirSync(this.inStore(join(this.root, TRASH_DIR))); } catch { return []; }
    const out: TrashEntry[] = [];
    for (const n of names) {
      const m = /^(x[0-9a-f]{8})\.json$/.exec(n);
      if (!m) continue;
      try {
        const { id, kind, project, label, removed } = this.readTrash(m[1]!);
        out.push({ id, kind, project, label, removed });
      } catch { /* unreadable entry */ }
    }
    return out.sort((a, b) => b.removed.localeCompare(a.removed) || a.id.localeCompare(b.id));
  }

  restoreTrash(id: string): TrashEntry {
    const rec = this.readTrash(id);
    const { kind, project, label, removed } = rec;
    if (kind === 'project') {
      if (this.hasProject(project) || existsSync(join(this.root, project))) {
        throw new VerdigrisError('CONFLICT', `a project named ${project} already exists`);
      }
      renameSync(join(this.trashPath(id), 'files'), this.projectDir(project));
    } else if (kind === 'finding') {
      this.requireProject(project);
      const f = rec.finding!;
      const path = this.findingsPath(project);
      withLock(path, () => {
        const content = readText(path) ?? `# ${project} findings\n`;
        if (parseFindings(project, content, this.today()).some((x) => x.finding.id === f.id)) {
          throw new VerdigrisError('CONFLICT', `finding ${f.id} is already in ${project}`);
        }
        const l = splitLines(content);
        insertUnderDate(l, f.created, formatFindingLine(f, new Map(rec.meta ?? []), false));
        writeFileAtomic(path, joinLines(l));
      });
    } else if (kind === 'task') {
      this.requireProject(project);
      const t = rec.task!;
      this.editTasks(project, (parsed, l) => {
        if (parsed.some((x) => x.task.id === t.id)) throw new VerdigrisError('CONFLICT', `task ${t.id} is already in ${project}`);
        const line = formatTaskLine(t, new Map(rec.meta ?? []));
        const at = parsed[rec.position ?? parsed.length];
        if (at) l.lines.splice(at.line, 0, line);
        else if (parsed.length) l.lines.splice(parsed[parsed.length - 1]!.line + 1, 0, line);
        else {
          while (l.lines.length && !l.lines[l.lines.length - 1]!.trim()) l.lines.pop();
          l.lines.push('', line, '');
        }
      });
    } else throw new VerdigrisError('INVALID', `unknown trash entry kind: ${String(kind)}`);
    this.dropTrash(id);
    return { id, kind, project, label, removed };
  }

  private dropTrash(id: string): void {
    rmSync(this.trashPath(id), { recursive: true, force: true });
    rmSync(this.trashPath(id, '.json'), { force: true });
  }

  emptyTrash(): number {
    const all = this.listTrash();
    for (const e of all) this.dropTrash(e.id);
    return all.length;
  }

  // Removes trash entries and ended sessions older than the retention window.
  // Retention in one pass: archive quiet projects, move long-withdrawn findings to the
  // trash, then prune old trash and sessions. Without apply it only reports.
  maintain(opts: { apply?: boolean } = {}): MaintenancePlan {
    const config = this.config();
    const now = this.now().getTime();
    const daysAgo = (date: string) => Math.floor((now - Date.parse(date.length === 10 ? date + 'T00:00:00Z' : date)) / 86_400_000);
    const plan: MaintenancePlan = { applied: !!opts.apply, archive: [], expire: [], prune: { trash: [], sessions: [] } };
    const sessions = this.listSessions();
    for (const project of this.listProjects()) {
      const content = readText(this.findingsPath(project)) ?? '';
      const parsed = parseFindings(project, content, this.today());
      const expireAfter = config.retention.expireAfterDays;
      if (expireAfter > 0) {
        for (const { finding: f, meta } of parsed) {
          if (f.status !== 'superseded' && f.status !== 'retracted') continue;
          const since = meta.get('changed') ?? f.created;
          if (!f.pinned && daysAgo(since) >= expireAfter) plan.expire.push({ project, id: f.id, status: f.status, since, text: f.text });
        }
      }
      const archiveAfter = config.retention.archiveAfterDays;
      if (archiveAfter > 0) {
        const dates: string[] = [];
        for (const { finding: f, meta } of parsed) dates.push(f.created, meta.get('changed') ?? f.created);
        for (const { task, meta } of parseTasks(project, readText(this.tasksPath(project)) ?? '', this.today())) dates.push(task.created, meta.get('done') ?? task.created);
        for (const s of sessions) if (s.project === project) dates.push(s.ended ?? s.started);
        const last = dates.filter((d) => !Number.isNaN(Date.parse(d))).sort().pop();
        // A project with no dated records at all is left alone: there is nothing to judge it by.
        if (last && daysAgo(last) >= archiveAfter) plan.archive.push({ project, lastActivity: last.slice(0, 10) });
      }
    }
    const cutoff = now - config.retentionDays * 86_400_000;
    for (const e of this.listTrash()) if (Date.parse(e.removed) < cutoff) plan.prune.trash.push(e.id);
    for (const s of sessions) if (s.ended && Date.parse(s.ended) < cutoff) plan.prune.sessions.push(s.id);
    if (!opts.apply) return plan;
    for (const e of plan.expire) this.removeFinding(e.project, e.id);
    for (const a of plan.archive) this.archiveProject(a.project);
    this.prune();
    return plan;
  }

  prune(): { trash: number; sessions: number } {
    const cutoff = this.now().getTime() - this.config().retentionDays * 86_400_000;
    let trash = 0;
    let sessions = 0;
    for (const e of this.listTrash()) {
      if (Date.parse(e.removed) < cutoff) { this.dropTrash(e.id); trash++; }
    }
    for (const s of this.listSessions()) {
      if (s.ended && Date.parse(s.ended) < cutoff) {
        try { unlinkSync(this.sessionFile(s.id)); sessions++; } catch { /* already gone */ }
      }
    }
    return { trash, sessions };
  }

  // ---- config ----

  private configPath(): string { return this.inStore(join(this.root, CONFIG_FILE)); }

  // Defaults merged with config.json. A broken file is reported, never ignored.
  config(): StoreConfig {
    const raw = readText(this.configPath());
    if (raw === undefined) return structuredClone(DEFAULT_CONFIG);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch {
      throw new VerdigrisError('INVALID', `${CONFIG_FILE} in the store is not valid JSON`);
    }
    try { return normaliseConfig(parsed); } catch (e) {
      throw new VerdigrisError('INVALID', `${CONFIG_FILE}: ${(e as Error).message}`);
    }
  }

  // value undefined removes the key, so the default applies again.
  setConfig(key: string, value: unknown): StoreConfig {
    if (!CONFIG_KEYS[key]) parseConfigValue(key, undefined);
    const parsed = value === undefined ? undefined : parseConfigValue(key, value);
    this.ensureRoot();
    const path = this.configPath();
    withLock(path, () => {
      const raw = readText(path);
      let cur: Record<string, unknown> = {};
      if (raw !== undefined) {
        try { cur = JSON.parse(raw) as Record<string, unknown>; } catch {
          throw new VerdigrisError('INVALID', `${CONFIG_FILE} in the store is not valid JSON`);
        }
        if (!cur || typeof cur !== 'object' || Array.isArray(cur)) cur = {};
      }
      configPut(cur, key, parsed);
      writeFileAtomic(path, `${JSON.stringify(cur, null, 2)}\n`);
    });
    return this.config();
  }

  // ---- export and import ----

  exportProject(project: string): ProjectExport {
    this.requireProject(project);
    return {
      format: 'verdigris-project',
      version: 1,
      project,
      exported: this.now().toISOString(),
      summary: this.getSummary(project) ?? '',
      findings: this.getFindings(project),
      tasks: this.getTasks(project),
    };
  }

  // Into a new project, or with merge into an existing one, skipping ids it already has.
  importProject(data: unknown, opts: { as?: string; merge?: boolean } = {}): ImportResult {
    const d = data as Partial<ProjectExport> | null;
    if (!d || typeof d !== 'object' || d.format !== 'verdigris-project' || d.version !== 1) {
      throw new VerdigrisError('INVALID', 'not a verdigris project export (format verdigris-project, version 1)');
    }
    const project = opts.as ?? d.project;
    if (typeof project !== 'string' || !validProjectName(project)) throw new VerdigrisError('INVALID', `invalid project name: ${JSON.stringify(project)}`);
    if (!Array.isArray(d.findings) || !Array.isArray(d.tasks)) throw new VerdigrisError('INVALID', 'export must list findings and tasks');
    const where = (what: string, i: number, msg: string) => new VerdigrisError('INVALID', `${what} ${i + 1}: ${msg}`);
    const findings = d.findings.map((raw, i): Finding => {
      const f = raw as Finding;
      if (!f || typeof f !== 'object') throw where('finding', i, 'not an object');
      if (!ID_PATTERN.f.test(String(f.id))) throw where('finding', i, 'bad id');
      if (typeof f.text !== 'string') throw where('finding', i, 'text missing');
      if (f.type !== undefined && !FINDING_TYPES.includes(f.type)) throw where('finding', i, 'unknown type');
      if (!FINDING_STATUSES.includes(f.status)) throw where('finding', i, 'unknown status');
      if (!DATE_PATTERN.test(String(f.created))) throw where('finding', i, 'created must be YYYY-MM-DD');
      const out: Finding = { id: f.id, project, text: cleanText(f.text), status: f.status, created: f.created };
      if (f.type) out.type = f.type;
      for (const k of ['source', 'reason'] as const) if (typeof f[k] === 'string' && f[k]) out[k] = cleanText(f[k], k);
      if (typeof f.supersededBy === 'string' && ID_PATTERN.f.test(f.supersededBy)) out.supersededBy = f.supersededBy;
      if (Array.isArray(f.contradicts)) out.contradicts = f.contradicts.filter((x) => ID_PATTERN.f.test(String(x)));
      if (f.pinned === true) out.pinned = true;
      if (f.review === true) out.review = true;
      if (typeof f.confidence === 'number' && f.confidence >= 0 && f.confidence <= 1) out.confidence = f.confidence;
      return out;
    });
    const tasks = d.tasks.map((raw, i): Task => {
      const t = raw as Task;
      if (!t || typeof t !== 'object') throw where('task', i, 'not an object');
      if (!ID_PATTERN.t.test(String(t.id))) throw where('task', i, 'bad id');
      if (typeof t.text !== 'string') throw where('task', i, 'text missing');
      if (!DATE_PATTERN.test(String(t.created))) throw where('task', i, 'created must be YYYY-MM-DD');
      return { id: t.id, project, text: cleanText(t.text), done: t.done === true, created: t.created };
    });
    const summary = typeof d.summary === 'string' ? d.summary : '';
    checkLength(summary, 'summary');

    const exists = this.hasProject(project);
    if (exists && !opts.merge) throw new VerdigrisError('CONFLICT', `a project named ${project} already exists; import with merge or under another name`);
    if (!exists) this.addProject(project, summary.trim() ? summary : undefined);
    this.createIfMissing(this.tasksPath(project), `# ${project} tasks\n`);
    const fPath = this.findingsPath(project);
    let skipped = 0;
    let fAdded = 0;
    withLock(fPath, () => {
      const content = readText(fPath) ?? `# ${project} findings\n`;
      const have = new Set(parseFindings(project, content, this.today()).map((p) => p.finding.id));
      const l = splitLines(content);
      for (const f of [...findings].sort((a, b) => a.created.localeCompare(b.created))) {
        if (have.has(f.id)) { skipped++; continue; }
        const meta: Meta = new Map();
        if (f.contradicts?.length) meta.set('contradicts', f.contradicts.join(','));
        insertUnderDate(l, f.created, formatFindingLine(f, meta, false));
        have.add(f.id);
        fAdded++;
      }
      writeFileAtomic(fPath, joinLines(l));
    });
    let tAdded = 0;
    this.editTasks(project, (parsed, l) => {
      const have = new Set(parsed.map((p) => p.task.id));
      let at = parsed.length ? parsed[parsed.length - 1]!.line + 1 : -1;
      if (at < 0) {
        while (l.lines.length && !l.lines[l.lines.length - 1]!.trim()) l.lines.pop();
        l.lines.push('');
        at = l.lines.length;
        l.lines.push('');
      }
      for (const t of tasks) {
        if (have.has(t.id)) { skipped++; continue; }
        const meta: Meta = new Map();
        if (t.done) meta.set('done', t.created);
        l.lines.splice(at++, 0, formatTaskLine(t, meta));
        have.add(t.id);
        tAdded++;
      }
    });
    return { project, findings: fAdded, tasks: tAdded, skipped };
  }

  // ---- stats ----

  stats(): StoreStats {
    const projects = this.listProjects();
    const byStatus = Object.fromEntries(FINDING_STATUSES.map((s) => [s, 0])) as Record<FindingStatus, number>;
    const byType = Object.fromEntries([...FINDING_TYPES, 'untyped'].map((t) => [t, 0])) as Record<FindingType | 'untyped', number>;
    const byAge = { fresh: 0, recent: 0, weathering: 0, settled: 0 };
    let total = 0, pinned = 0, review = 0, open = 0, done = 0;
    let oldest: string | undefined, newest: string | undefined;
    const now = this.now().getTime();
    for (const p of projects) {
      for (const f of this.getFindings(p)) {
        total++;
        byStatus[f.status]++;
        byType[f.type ?? 'untyped']++;
        if (f.pinned) pinned++;
        if (f.review) review++;
        if (!oldest || f.created < oldest) oldest = f.created;
        if (!newest || f.created > newest) newest = f.created;
        const days = (now - Date.parse(`${f.created}T00:00:00`)) / 86_400_000;
        if (days < 30) byAge.fresh++; else if (days < 120) byAge.recent++; else if (days < 365) byAge.weathering++; else byAge.settled++;
      }
      for (const t of this.getTasks(p)) { if (t.done) done++; else open++; }
    }
    const sessions = this.listSessions();
    const findings: StoreStats['findings'] = { total, byStatus, byType, pinned, review, byAge };
    if (oldest) findings.oldest = oldest;
    if (newest) findings.newest = newest;
    return {
      projects: projects.length,
      archived: this.listArchived().length,
      findings,
      tasks: { open, done },
      sessions: { total: sessions.length, open: sessions.filter((s) => !s.ended).length },
      trash: this.listTrash().length,
    };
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
      status UNINDEXED, created UNINDEXED, pinned UNINDEXED, tokenize = 'porter unicode61')`);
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
      rows.push({ body: summary, project, kind: 'doc', id: `${project}/${SUMMARY_FILE}`, type: '', status: '', created: '', pinned: '' });
    }
    for (const f of findings) {
      rows.push({ body: f.text, project, kind: 'finding', id: f.id, type: f.type ?? '', status: f.status, created: f.created, pinned: f.pinned ? '1' : '' });
    }
    for (const t of tasks) {
      if (t.done) continue;
      rows.push({ body: t.text, project, kind: 'task', id: t.id, type: '', status: '', created: t.created, pinned: '' });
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
    this.indexGeneration++;

    db.exec('BEGIN IMMEDIATE');
    try {
      const delRows = db.prepare('DELETE FROM entries WHERE project = ?');
      const delSig = db.prepare('DELETE FROM meta WHERE k = ?');
      const setSig = db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)');
      const ins = db.prepare('INSERT INTO entries (body, project, kind, id, type, status, created, pinned) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      if (full) {
        db.exec('DELETE FROM entries');
        db.exec("DELETE FROM meta WHERE k LIKE 'sig:%'");
      }
      for (const p of removed) { delRows.run(p); delSig.run(`sig:${p}`); }
      for (const p of changed) {
        if (!full) delRows.run(p);
        for (const r of this.projectRows(p)) ins.run(r.body, r.project, r.kind, r.id, r.type, r.status, r.created, r.pinned);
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

  // Answers expansion's questions from the index. Only a word that matches nothing
  // loads the term list, and that is kept until the index changes.
  private lexicon(db: DatabaseSync): Lexicon {
    const hit = db.prepare('SELECT 1 FROM entries WHERE entries MATCH ? LIMIT 1');
    const bodies = db.prepare('SELECT body FROM entries WHERE entries MATCH ? LIMIT 50');
    const seen = new Map<string, boolean>();
    return {
      known: (w) => {
        if (!seen.has(w)) seen.set(w, hit.get(matchTerm(w)) !== undefined);
        return seen.get(w)!;
      },
      near: (w) => {
        if (this.stemCache?.generation !== this.indexGeneration) {
          db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS temp.entry_terms USING fts5vocab(main, entries, row)');
          const rows = db.prepare('SELECT term, doc FROM temp.entry_terms').all() as { term: string; doc: number }[];
          this.stemCache = { generation: this.indexGeneration, stems: new StemIndex(rows) };
        }
        return this.stemCache.stems.near(w);
      },
      abbreviationsOf: (w) => {
        if (w.length > 10) return [];
        const out = new Set<string>();
        for (const { body } of bodies.all(`"${w}"`) as { body: string }[]) for (const long of spelledOut(body, w)) out.add(long);
        return [...out];
      },
    };
  }

  // How much of the query each candidate answers, from 0 to 1. Every query word is
  // a concept weighted by how rare it is in the store; a candidate earns the weight
  // of the best variant of that concept it contains.
  private coverage(db: DatabaseSync, concepts: ReturnType<typeof expandQuery>, rowids: number[]): Map<number, number> {
    const total = Math.max(1, (db.prepare('SELECT count(*) AS n FROM entries').get() as { n: number }).n);
    // One pass per variant over its posting list gives both how common the concept
    // is and which candidates hold it.
    const rows = db.prepare('SELECT rowid AS rid FROM entries WHERE entries MATCH ?');
    const wanted = new Set(rowids);
    const earned = new Map<number, number>();
    let possible = 0;
    for (const c of concepts) {
      const holders = new Set<number>();
      const best = new Map<number, number>();
      for (const v of c.variants) {
        for (const { rid } of rows.all(variantTerm(v)) as { rid: number }[]) {
          holders.add(rid);
          if (wanted.has(rid)) best.set(rid, Math.max(best.get(rid) ?? 0, v.weight));
        }
      }
      const idf = Math.log(1 + total / Math.max(1, holders.size));
      possible += idf;
      for (const [rid, w] of best) earned.set(rid, (earned.get(rid) ?? 0) + idf * w);
    }
    for (const [rid, e] of earned) earned.set(rid, possible ? e / possible : 0);
    return earned;
  }

  // Scores are in (0, 1]. Text relevance is divided by the best relevance among the
  // matches for this query, so it is 1 for the strongest match whatever the size or
  // make-up of the store. With expansion (the default) text relevance is half bm25
  // over the expanded query and half coverage: the share of the query's words, each
  // weighted by rarity, that a match holds directly or through a variant. With
  // expand: false it is bm25 over the query's own words alone. It is then multiplied by the age decay
  // (findings only, 0.05..1) and by 0.5 for contradicted findings. The most
  // relevant hit therefore scores exactly its own weight: 1 for docs, tasks and
  // fresh or never-decaying findings, as low as 0.025 for an old contradicted one.
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    if (opts.project !== undefined) checkProject(opts.project);
    if (opts.type !== undefined && !FINDING_TYPES.includes(opts.type)) {
      throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    }
    const words = queryWords(query);
    if (!words.length) return [];
    if (!existsSync(this.root)) return [];
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 200));
    const db = this.freshDb();
    const expand = opts.expand !== false;
    const concepts = expand ? expandQuery(words, this.lexicon(db)) : [];
    const match = expand ? [...new Set(concepts.flatMap((c) => c.variants.map(variantTerm)))].slice(0, 48).join(' OR ') : words.map(matchTerm).join(' OR ');

    const where = ['entries MATCH ?'];
    const args: (string | number)[] = [match];
    if (opts.project) { where.push('project = ?'); args.push(opts.project); }
    if (opts.type) { where.push("kind = 'finding' AND type = ?"); args.push(opts.type); }
    if (opts.status) { where.push("kind = 'finding' AND status = ?"); args.push(opts.status); }
    else if (!opts.includeHistory) where.push("status NOT IN ('superseded', 'retracted')");
    args.push(Math.max(50, limit * 5));

    const rows = db.prepare(
      `SELECT rowid AS rid, id, project, kind, type, status, created, pinned, body,
              snippet(entries, 0, '', '', '…', 24) AS snip, bm25(entries) AS rank
       FROM entries WHERE ${where.join(' AND ')} ORDER BY rank LIMIT ?`,
    ).all(...args) as unknown as (IndexRow & { rid: number; snip: string; rank: number })[];
    if (!rows.length) return [];

    // bm25 is negative, lower is better. A term found in half the rows or more
    // gets a near-zero weight, so only the ratio to the best match is meaningful.
    const bm25 = (r: { rank: number }) => Math.max(-r.rank, 1e-12);
    const bestBm25 = Math.max(...rows.map(bm25));
    const cover = expand ? this.coverage(db, concepts, rows.map((r) => r.rid)) : undefined;
    const relevance = (r: { rid: number; rank: number }) =>
      cover ? SEARCH_TEXT_WEIGHT * (bm25(r) / bestBm25) + (1 - SEARCH_TEXT_WEIGHT) * (cover.get(r.rid) ?? 0) : bm25(r);
    const best = Math.max(...rows.map(relevance), 1e-12);
    const now = this.now();
    const hits = rows.map((r): SearchHit => {
      const type = (r.type || undefined) as FindingType | undefined;
      let score = Math.min(1, relevance(r) / best);
      // Pinned findings are truths: they never decay.
      if (r.kind === 'finding') {
        if (!r.pinned) score *= decayFactor(type, r.created, now);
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
      if (r.pinned) hit.pinned = true;
      return hit;
    });
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return hits.slice(0, limit);
  }
}

export function openStore(root?: string, opts?: OpenStoreOptions): VerdigrisStore {
  return new VerdigrisStore(root, opts);
}
