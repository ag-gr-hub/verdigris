// Markdown-backed store with a rebuildable SQLite FTS5 index.
//
// Sources import each other with '.ts' specifiers so tests can run them directly
// under --experimental-strip-types; tsc rewrites them to '.js' when it builds.

import {
  accessSync, chmodSync, constants, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type {
  Finding, FindingStatus, FindingType, Graph, GraphEdge, GraphNode, SearchHit, SearchOptions, SessionRecord, Store, Task,
} from './types.ts';

import { SearchIndex } from './search-index.ts';
import { envValue } from './env.ts';
import {
  checkLength, checkProject, cleanText, DATE_PATTERN, FINDING_STATUSES, FINDING_TYPES, ID_PATTERN, isoDate, MAX_SUGGESTIONS, newId,
  sameText, validProjectName, VerdigrisError,
} from './validate.ts';
import {
  ARCHIVE_DIR, CONFIG_FILE, FINDINGS_FILE, INDEX_FILE, REPOS_FILE, SESSIONS_DIR, STORE_GITIGNORE_LINES, SUMMARY_FILE, TASKS_FILE, TRASH_DIR,
} from './layout.ts';
import { joinLines, renameWithRetry, readText, realOrNearest, splitLines, withLock, writeFileAtomic, type Lines } from './files.ts';
import {
  DATE_HEADING, formatFindingLine, formatTaskLine, insertUnderDate, parseFindings, parseTasks,
  type Meta, type ParsedFinding, type ParsedTask,
} from './format.ts';
import { GRAPH_MAX_NODES, GRAPH_MAX_TERMS, graphTerms } from './graph.ts';
import { CONFIG_KEYS, configPut, DEFAULT_CONFIG, normaliseConfig, parseConfigValue, type StoreConfig } from './config.ts';
import type {
  FindingHistory, ImportResult, MaintenancePlan, ProjectExport, ReviewItem, SessionEnd, SimilarFinding, StoreStats, Suggestion, SuggestionResult, TrashEntry, TrashRecord,
} from './records.ts';
import { nearDuplicates } from './similar.ts';
import { checkLinks, cleanCommit, cleanPaths, insideRepo, repoHead, repoTop, resolveCommit, type Staleness } from './links.ts';

// The store's public surface was once this one file; these keep every name importable from here.
export { FINDING_STATUSES, FINDING_TYPES, isoDate, MAX_SUGGESTIONS, MAX_TEXT, newId, normalText, sameText, validProjectName, VerdigrisError } from './validate.ts';
export { STORE_GITIGNORE_LINES } from './layout.ts';
export { withLock, writeFileAtomic, type LockOptions } from './files.ts';
export { duplicateIds, formatMeta, parseFindings, parseMeta, parseTasks } from './format.ts';
export { decayFactor, queryWords, sanitizeQuery } from './scoring.ts';
export { GRAPH_MAX_NODES, GRAPH_MAX_TERMS, graphTerms } from './graph.ts';
export { CONFIG_KEYS, DEFAULT_CONFIG, parseConfigValue, type StoreConfig } from './config.ts';
export type { FindingHistory, ImportResult, MaintenancePlan, ProjectExport, ReviewItem, StoreStats, TrashEntry } from './records.ts';

// ---------- store ----------

export interface OpenStoreOptions { now?: () => Date }

export class VerdigrisStore implements Store {
  readonly root: string;
  private readonly now: () => Date;
  private readonly index: SearchIndex;

  constructor(root?: string, opts: OpenStoreOptions = {}) {
    this.root = resolve(root ?? envValue('VERDIGRIS_HOME') ?? join(homedir(), '.verdigris'));
    this.now = opts.now ?? (() => new Date());
    this.index = new SearchIndex({
      root: this.root,
      store: this,
      now: () => this.now(),
      indexPath: () => this.inStore(join(this.root, INDEX_FILE)),
      writable: () => this.writable(),
      prepare: () => this.ensureRoot(),
    });
  }

  private today(): string { return isoDate(this.now()); }

  // Every path the store reads or writes goes through here: after resolving
  // symlinks it must still lie inside the (resolved) store root.
  private inStore(path: string): string {
    const rel = relative(realOrNearest(this.root), realOrNearest(path));
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new VerdigrisError('INVALID', `${basename(path)} resolves outside the store through a symbolic link`);
    }
    return path;
  }

  private projectDir(project: string): string {
    checkProject(project);
    const path = this.inStore(join(this.root, project));
    if ((process.platform === 'win32' || process.platform === 'darwin') && existsSync(path)) this.checkProjectSpelling(project);
    return path;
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

  private checkProjectSpelling(project: string): void {
    const names = this.listProjects();
    if (!names.includes(project) && names.some(name => name.toLowerCase() === project.toLowerCase())) {
      throw new VerdigrisError('CONFLICT', `a project with different capitalization already exists: ${project}`);
    }
  }

  // Creates the directory only; files are created under their own lock by the writer.
  private ensureProjectDir(project: string): string {
    const dir = this.projectDir(project);
    this.ensureRoot();
    this.checkProjectSpelling(project);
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
  //
  // The same text as a finding in use is refused with that finding's id. A near-duplicate
  // (see similar.ts) is refused with the close findings, unless force is set, or supersedes
  // names the finding the new one replaces.
  //
  // paths link it to files in the project's repository, at commit (HEAD when the repository
  // is known and no commit is given); see links.ts.
  addFinding(project: string, text: string, opts: { type?: FindingType; source?: string; confidence?: number; review?: boolean; suggested?: boolean; force?: boolean; supersedes?: string; paths?: string[]; commit?: string } = {}): Finding {
    if (opts.type && !FINDING_TYPES.includes(opts.type)) throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    const c = opts.confidence;
    if (c !== undefined && !(typeof c === 'number' && c >= 0 && c <= 1)) throw new VerdigrisError('INVALID', 'confidence must be a number from 0 to 1');
    let review = opts.review === true || opts.suggested === true;
    if (c !== undefined && !review) {
      let floor = DEFAULT_CONFIG.reviewBelow;
      try { floor = this.config().reviewBelow; } catch { /* a broken config keeps the default */ }
      review = c < floor;
    }
    const clean = cleanText(text);
    const source = opts.source ? opts.source.replace(/\s+/g, '-').slice(0, 100) : undefined;
    checkProject(project);
    const link = this.planLink(project, opts.paths, opts.commit);
    this.ensureProjectDir(project);
    const path = this.findingsPath(project);
    const added = withLock(path, () => {
      const content = readText(path) ?? `# ${project} findings\n`;
      const today = this.today();
      const existing = parseFindings(project, content, today);
      const live = existing.map((p) => p.finding).filter((f) => f.status === 'active' || f.status === 'contradicted');
      if (opts.supersedes !== undefined && !live.some((f) => f.id === opts.supersedes)) {
        const old = existing.find((p) => p.finding.id === opts.supersedes);
        throw new VerdigrisError(old ? 'CONFLICT' : 'NOT_FOUND', old ? `finding ${opts.supersedes} is ${old.finding.status}; only a finding in use can be superseded` : `finding ${opts.supersedes} not found in ${project}`);
      }
      const same = live.find((f) => sameText(f.text, clean));
      if (same) throw new VerdigrisError('CONFLICT', `${project} already has this finding as ${same.id}`, { duplicate: same.id });
      if (!opts.force) {
        const close = nearDuplicates(clean, live.filter((f) => f.id !== opts.supersedes));
        if (close.length) {
          const similar: SimilarFinding[] = close.map(({ item, score }) => ({ id: item.id, text: item.text, score }));
          throw new VerdigrisError('CONFLICT', `${project} has a finding that reads the same: ${similar.map((s) => `${s.id} "${s.text}"`).join(', ')}`, { similar });
        }
      }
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
      if (opts.suggested) finding.suggested = true;
      if (c !== undefined) finding.confidence = Math.round(c * 1000) / 1000;
      Object.assign(finding, link);
      const l = splitLines(content);
      insertUnderDate(l, today, formatFindingLine(finding, new Map(), false));
      writeFileAtomic(path, joinLines(l));
      return finding;
    });
    if (opts.supersedes) this.supersede(project, opts.supersedes, added.id);
    return added;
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
  // paths: null unlinks the finding. New paths are linked at commit, or at HEAD; a commit
  // on its own moves the existing link, which is how a finding is marked as checked again.
  updateFinding(project: string, id: string, patch: { text?: string; type?: FindingType | null; paths?: string[] | null; commit?: string }): Finding {
    if (patch.type !== undefined && patch.type !== null && !FINDING_TYPES.includes(patch.type)) {
      throw new VerdigrisError('INVALID', `unknown finding type: ${String(patch.type)}`);
    }
    const text = patch.text === undefined ? undefined : cleanText(patch.text);
    let link: { paths?: string[]; commit?: string } | null | undefined;
    if (patch.paths === null) {
      if (patch.commit !== undefined) throw new VerdigrisError('INVALID', 'a commit needs paths to link');
      link = null;
    } else if (patch.paths !== undefined || patch.commit !== undefined) {
      const paths = patch.paths ?? this.getFinding(project, id)?.paths;
      if (!paths?.length) throw new VerdigrisError('INVALID', `finding ${id} links no paths; give paths with the commit`);
      link = this.planLink(project, paths, patch.commit);
    }
    let updated: Finding | undefined;
    this.updateFindings(project, [id], (f) => {
      if (text !== undefined) f.text = text;
      if (patch.type === null) delete f.type;
      else if (patch.type !== undefined) f.type = patch.type;
      if (link !== undefined) { delete f.paths; delete f.commit; if (link) Object.assign(f, link); }
      updated = { ...f };
    });
    return updated!;
  }

  // ---- links to a repository ----

  private reposFile(): string {
    return this.inStore(join(this.root, REPOS_FILE));
  }

  private repos(): Record<string, string> {
    try {
      const data = JSON.parse(readText(this.reposFile()) ?? '{}');
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch { return {}; }
  }

  private writeRepos(change: (all: Record<string, string>) => void): void {
    this.ensureRoot();
    const path = this.reposFile();
    withLock(path, () => {
      const all = this.repos();
      change(all);
      writeFileAtomic(path, JSON.stringify(all, null, 2) + '\n');
    });
  }

  // The project's repository on this machine, while it is still there.
  repoFor(project: string): string | undefined {
    const dir = this.repos()[project];
    if (typeof dir !== 'string' || !isAbsolute(dir)) return undefined;
    try {
      return statSync(dir).isDirectory() ? realpathSync.native(dir) : undefined;
    } catch { return undefined; }
  }

  // Remembers the Git work tree holding dir as the project's repository; null forgets it.
  // Returns the repository folder's name, never its full path.
  setRepo(project: string, dir: string | null): { project: string; repo: string | null } {
    this.requireProject(project);
    if (dir === null) {
      this.writeRepos((all) => { delete all[project]; });
      return { project, repo: null };
    }
    const top = repoTop(dir);
    if (!top) throw new VerdigrisError('INVALID', 'that folder is not in a Git repository');
    this.writeRepos((all) => { all[project] = top; });
    return { project, repo: basename(top) };
  }

  private planLink(project: string, paths: string[] | undefined, commit: string | undefined): { paths?: string[]; commit?: string } {
    if (paths === undefined) {
      if (commit !== undefined) throw new VerdigrisError('INVALID', 'a commit needs paths to link');
      return {};
    }
    const clean = cleanPaths(paths);
    if (!clean.length) {
      if (commit !== undefined) throw new VerdigrisError('INVALID', 'a commit needs paths to link');
      return {};
    }
    const repo = this.repoFor(project);
    const head = commit?.trim().toUpperCase() === 'HEAD';
    let at = commit === undefined || head ? undefined : cleanCommit(commit);
    if (repo) {
      clean.forEach((p, i) => { if (!insideRepo(repo, p)) throw new VerdigrisError('INVALID', `path ${i + 1} leads out of the repository through a link`); });
      if (at) {
        const full = resolveCommit(repo, at);
        if (!full) throw new VerdigrisError('INVALID', `commit ${at} is not in ${project}'s repository`);
        at = full;
      } else at = repoHead(repo);
    } else if (head) throw new VerdigrisError('INVALID', `${project} has no repository on this machine to read HEAD from; see vg project repo`);
    return at ? { paths: clean, commit: at } : { paths: clean };
  }

  // Which of these findings link files that changed or were deleted since their commit. Only
  // projects whose repository is known can be checked; the rest are never stale.
  staleness(findings: Finding[]): Map<string, Staleness> {
    const out = new Map<string, Staleness>();
    const byProject = new Map<string, Finding[]>();
    for (const f of findings) if (f.paths?.length && f.commit) byProject.set(f.project, [...(byProject.get(f.project) ?? []), f]);
    for (const [project, list] of byProject) {
      const repo = this.repoFor(project);
      if (repo) for (const [id, s] of checkLinks(repo, list)) out.set(id, s);
    }
    return out;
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

  // Ends a session. Findings the agent suggests go to the review queue as suggestions:
  // nothing becomes active, searchable or visible to the hooks until someone approves it.
  endSession(id: string, summary: string, suggestions: Suggestion[] = []): SessionEnd {
    if (!/^s[0-9a-f]{8}$/.test(id)) throw new VerdigrisError('INVALID', `invalid session id: ${id}`);
    checkLength(summary, 'summary');
    const path = this.sessionFile(id);
    if (!existsSync(path)) throw new VerdigrisError('NOT_FOUND', `session ${id} not found`);
    const session = JSON.parse(readText(path) ?? '{}') as SessionRecord;
    // Check every suggestion before the session is closed, so a bad one changes nothing.
    const plan = this.planSuggestions(suggestions, session.project);
    withLock(path, () => {
      const raw = readText(path);
      if (raw === undefined) throw new VerdigrisError('NOT_FOUND', `session ${id} not found`);
      const rec = JSON.parse(raw) as SessionRecord;
      rec.ended = this.now().toISOString();
      rec.summary = summary.trim();
      writeFileAtomic(path, `${JSON.stringify(rec, null, 2)}\n`);
    });
    const result = this.applySuggestions(plan, 'session:' + id);
    return { id, ...result };
  }

  // Suggestions outside a session end, such as from the MCP suggest_findings tool.
  suggestFindings(suggestions: Suggestion[], opts: { project?: string; source?: string } = {}): SuggestionResult {
    return this.applySuggestions(this.planSuggestions(suggestions, opts.project), opts.source);
  }

  private planSuggestions(suggestions: Suggestion[], fallbackProject?: string): { project: string; text: string; type?: FindingType }[] {
    if (!Array.isArray(suggestions)) throw new VerdigrisError('INVALID', 'suggestions must be a list');
    if (suggestions.length > MAX_SUGGESTIONS) throw new VerdigrisError('INVALID', `at most ${MAX_SUGGESTIONS} suggestions at a time, got ${suggestions.length}`);
    return suggestions.map((s, i) => {
      const where = `suggestion ${i + 1}`;
      if (!s || typeof s !== 'object' || typeof s.text !== 'string') throw new VerdigrisError('INVALID', `${where}: text is missing`);
      const project = s.project ?? fallbackProject;
      if (!project) throw new VerdigrisError('INVALID', `${where}: name a project, or start the session in one`);
      this.requireProject(project);
      if (s.type !== undefined && !FINDING_TYPES.includes(s.type)) throw new VerdigrisError('INVALID', `${where}: unknown finding type: ${String(s.type)}`);
      const text = cleanText(s.text, where);
      return s.type ? { project, text, type: s.type } : { project, text };
    });
  }

  private applySuggestions(plan: { project: string; text: string; type?: FindingType }[], source?: string): SuggestionResult {
    const suggested: Finding[] = [];
    const skipped: SuggestionResult['skipped'] = [];
    for (const s of plan) {
      const same = this.getFindings(s.project).find((f) => sameText(f.text, s.text) && f.status !== 'retracted');
      const queued = suggested.find((f) => f.project === s.project && sameText(f.text, s.text));
      if (same || queued) { skipped.push({ project: s.project, text: s.text, reason: 'duplicate', id: (same ?? queued)!.id }); continue; }
      suggested.push(this.addFinding(s.project, s.text, { type: s.type, source, suggested: true, force: true }));
    }
    return { suggested, skipped };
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
    this.checkProjectSpelling(to);
    if (this.hasProject(to) || existsSync(join(this.root, to))) throw new VerdigrisError('CONFLICT', `a project named ${to} already exists`);
    renameWithRetry(this.projectDir(from), this.projectDir(to));
    this.retitle(this.projectDir(to), from, to);
    if (this.repos()[from]) this.writeRepos((all) => { all[to] = all[from]!; delete all[from]; });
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
    renameWithRetry(this.projectDir(name), target);
  }

  unarchiveProject(name: string): void {
    const source = this.archiveDir(name);
    if (!existsSync(source)) throw new VerdigrisError('NOT_FOUND', `no archived project named ${name}`);
    this.checkProjectSpelling(name);
    if (this.hasProject(name) || existsSync(join(this.root, name))) throw new VerdigrisError('CONFLICT', `a project named ${name} already exists`);
    renameWithRetry(source, this.projectDir(name));
  }

  // Moves the whole project to the trash, from where restoreTrash brings it back.
  deleteProject(name: string): TrashEntry {
    this.requireProject(name);
    const findings = this.getFindings(name).length;
    const entry = this.newTrash('project', name, `${name} (${findings} ${findings === 1 ? 'finding' : 'findings'})`);
    const dir = this.trashPath(entry.id);
    mkdirSync(dir, { recursive: true });
    renameWithRetry(this.projectDir(name), join(dir, 'files'));
    this.writeTrash({ ...entry });
    if (this.repos()[name]) this.writeRepos((all) => { delete all[name]; });
    return entry;
  }

  // ---- findings: pin, review, history, removal ----

  setPinned(project: string, id: string, pinned: boolean): Finding {
    let out: Finding | undefined;
    this.updateFindings(project, [id], (f) => {
      if (pinned && f.suggested) throw new VerdigrisError('INVALID', `finding ${id} is a suggestion; approve it before pinning it`);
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
      const live = all.filter((f) => f.status !== 'superseded' && f.status !== 'retracted');
      const stale = this.staleness(live.filter((f) => !f.suggested));
      for (const f of live) {
        const reasons: ReviewItem['reasons'] = [];
        if (f.suggested) reasons.push('suggested');
        else if (f.review) reasons.push(f.confidence !== undefined ? 'low-confidence' : 'flagged');
        if (f.status === 'contradicted') reasons.push('contradicted');
        if (stale.has(f.id)) reasons.push('stale');
        if (!reasons.length) continue;
        const conflicts = (f.contradicts ?? []).map((x) => byId.get(x)).filter((x): x is Finding => !!x);
        out.push({ finding: f, reasons, conflicts, ...(stale.has(f.id) ? { stale: stale.get(f.id) } : {}) });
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
      this.updateFindings(project, [id], (x, meta) => { delete x.review; delete x.suggested; delete x.contradicts; meta.delete('contradicts'); });
      this.releaseContradictions(project, id);
      return this.getFinding(project, id)!;
    }
    if (decision !== 'approve') throw new VerdigrisError('INVALID', `unknown review decision: ${String(decision)}`);
    const losers = (f.contradicts ?? []).filter((x) => this.getFinding(project, x));
    // Approving says the finding holds now, so a link to files moves to the current commit.
    const repo = f.paths?.length ? this.repoFor(project) : undefined;
    const head = repo ? repoHead(repo) : undefined;
    this.updateFindings(project, [id], (x, meta) => {
      if (head) x.commit = head;
      delete x.review;
      delete x.suggested;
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
      this.checkProjectSpelling(project);
      if (this.hasProject(project) || existsSync(join(this.root, project))) {
        throw new VerdigrisError('CONFLICT', `a project named ${project} already exists`);
      }
      renameWithRetry(join(this.trashPath(id), 'files'), this.projectDir(project));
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
    if (typeof d.project !== 'string' || !validProjectName(d.project)) throw new VerdigrisError('INVALID', 'invalid source project name');
    if (d.summary !== undefined && typeof d.summary !== 'string') throw new VerdigrisError('INVALID', 'summary must be text');
    if (d.exported !== undefined && typeof d.exported !== 'string') throw new VerdigrisError('INVALID', 'exported must be a timestamp string');
    const project = opts.as ?? d.project;
    if (typeof project !== 'string' || !validProjectName(project)) throw new VerdigrisError('INVALID', `invalid project name: ${JSON.stringify(project)}`);
    if (!Array.isArray(d.findings) || !Array.isArray(d.tasks)) throw new VerdigrisError('INVALID', 'export must list findings and tasks');
    const where = (what: string, i: number, msg: string) => new VerdigrisError('INVALID', `${what} ${i + 1}: ${msg}`);
    const findings = d.findings.map((raw, i): Finding => {
      const f = raw as Finding;
      if (!f || typeof f !== 'object') throw where('finding', i, 'not an object');
      if (typeof f.id !== 'string' || !ID_PATTERN.f.test(f.id)) throw where('finding', i, 'id must be f followed by 8 hex digits');
      if (typeof f.text !== 'string') throw where('finding', i, 'text is missing');
      if (f.type !== undefined && !FINDING_TYPES.includes(f.type)) throw where('finding', i, `type must be one of ${FINDING_TYPES.join(', ')}`);
      if (!FINDING_STATUSES.includes(f.status)) throw where('finding', i, `status must be one of ${FINDING_STATUSES.join(', ')}`);
      if (typeof f.created !== 'string' || !DATE_PATTERN.test(f.created)) throw where('finding', i, 'created must be YYYY-MM-DD');
      for (const key of ['reason', 'source', 'project'] as const) {
        if (f[key] !== undefined && typeof f[key] !== 'string') throw where('finding', i, key + ' must be text');
      }
      for (const key of ['pinned', 'review', 'suggested'] as const) {
        if (f[key] !== undefined && typeof f[key] !== 'boolean') throw where('finding', i, key + ' must be boolean');
      }
      if (f.confidence !== undefined && !(typeof f.confidence === 'number' && f.confidence >= 0 && f.confidence <= 1)) throw where('finding', i, 'invalid confidence');
      const isFindingId = (id: unknown) => typeof id === 'string' && ID_PATTERN.f.test(id);
      if (f.supersededBy !== undefined && !isFindingId(f.supersededBy)) throw where('finding', i, 'invalid supersededBy');
      if (f.contradicts !== undefined && !(Array.isArray(f.contradicts) && f.contradicts.every(isFindingId))) throw where('finding', i, 'invalid contradicts');
      const out: Finding = { id: f.id, project, text: cleanText(f.text), status: f.status, created: f.created };
      if (f.type) out.type = f.type;
      for (const k of ['source', 'reason'] as const) if (typeof f[k] === 'string' && f[k]) out[k] = cleanText(f[k], k);
      if (typeof f.supersededBy === 'string' && ID_PATTERN.f.test(f.supersededBy)) out.supersededBy = f.supersededBy;
      if (Array.isArray(f.contradicts)) out.contradicts = f.contradicts.filter((x) => ID_PATTERN.f.test(String(x)));
      if (f.pinned === true) out.pinned = true;
      if (f.review === true) out.review = true;
      if (f.suggested === true) out.suggested = true;
      if (typeof f.confidence === 'number' && f.confidence >= 0 && f.confidence <= 1) out.confidence = f.confidence;
      try {
        if (f.paths !== undefined) { const paths = cleanPaths(f.paths); if (paths.length) out.paths = paths; }
        if (f.commit !== undefined) out.commit = cleanCommit(f.commit);
      } catch (e) { throw where('finding', i, (e as Error).message); }
      if (out.commit && !out.paths) throw where('finding', i, 'a commit needs paths to link');
      return out;
    });
    const tasks = d.tasks.map((raw, i): Task => {
      const t = raw as Task;
      if (!t || typeof t !== 'object') throw where('task', i, 'not an object');
      if (typeof t.id !== 'string' || !ID_PATTERN.t.test(t.id)) throw where('task', i, 'id must be t followed by 8 hex digits');
      if (typeof t.text !== 'string') throw where('task', i, 'text is missing');
      if (typeof t.created !== 'string' || !DATE_PATTERN.test(t.created)) throw where('task', i, 'created must be YYYY-MM-DD');
      if (t.project !== undefined && typeof t.project !== 'string') throw where('task', i, 'project must be text');
      if (typeof t.done !== 'boolean') throw where('task', i, 'done must be boolean');
      return { id: t.id, project, text: cleanText(t.text), done: t.done === true, created: t.created };
    });
    const summary = typeof d.summary === 'string' ? d.summary : '';
    checkLength(summary, 'summary');

    this.ensureRoot();
    const dir = this.projectDir(project);
    const apply = (fPath: string, tPath: string) => {
      let skipped = 0;
      let fAdded = 0;
      let findingsText: string;
      const duplicates: ImportResult['duplicates'] = [];
      const similar: ImportResult['similar'] = [];
      const previous = readText(fPath);
      {
        const content = previous ?? `# ${project} findings\n`;
        const present = parseFindings(project, content, this.today()).map((p) => p.finding);
        const have = new Set(present.map((f) => f.id));
        const inUse = (f: Finding) => f.status === 'active' || f.status === 'contradicted';
        // A finding in use whose text is already in use under another id is left out, and
        // links to it point at the one kept. One that only reads close is kept and reported.
        const live = present.filter(inUse);
        const keep: Finding[] = [];
        const renamed = new Map<string, string>();
        for (const f of [...findings].sort((a, b) => a.created.localeCompare(b.created))) {
          if (have.has(f.id)) { skipped++; continue; }
          if (inUse(f)) {
            const same = live.find((o) => sameText(o.text, f.text));
            if (same) { duplicates.push({ id: f.id, existing: same.id }); renamed.set(f.id, same.id); continue; }
            const close = nearDuplicates(f.text, live, 1)[0];
            if (close) similar.push({ id: f.id, existing: close.item.id });
            live.push(f);
          }
          have.add(f.id);
          keep.push(f);
        }
        const l = splitLines(content);
        for (const f of keep) {
          if (f.supersededBy && renamed.has(f.supersededBy)) f.supersededBy = renamed.get(f.supersededBy);
          if (f.contradicts) f.contradicts = [...new Set(f.contradicts.map((id) => renamed.get(id) ?? id))];
          const meta: Meta = new Map();
          if (f.contradicts?.length) meta.set('contradicts', f.contradicts.join(','));
          insertUnderDate(l, f.created, formatFindingLine(f, meta, false));
          fAdded++;
        }
        findingsText = joinLines(l);
      }
      let tAdded = 0;
      const taskContent = readText(tPath) ?? `# ${project} tasks\n`;
      const parsed = parseTasks(project, taskContent, this.today());
      const l = splitLines(taskContent);
      {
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
      }
      const stage = mkdtempSync(join(dirname(fPath), '.import-'));
      try {
        const nextFindings = join(stage, FINDINGS_FILE), nextTasks = join(stage, TASKS_FILE);
        const backup = join(stage, 'original');
        writeFileSync(nextFindings, findingsText);
        writeFileSync(nextTasks, joinLines(l));
        if (previous !== undefined) {
          chmodSync(nextFindings, statSync(fPath).mode & 0o7777);
          linkSync(fPath, backup);
        }
        if (existsSync(tPath)) chmodSync(nextTasks, statSync(tPath).mode & 0o7777);
        renameWithRetry(nextFindings, fPath);
        try { renameWithRetry(nextTasks, tPath); }
        catch (error) {
          if (previous !== undefined) renameWithRetry(backup, fPath);
          else unlinkSync(fPath);
          throw error;
        }
      } finally { rmSync(stage, { recursive: true, force: true }); }
      return { project, findings: fAdded, tasks: tAdded, skipped, duplicates, similar };
    };
    return withLock(join(this.root, '.import-' + project), () => {
      this.checkProjectSpelling(project);
      if (this.hasProject(project)) {
        if (!opts.merge) throw new VerdigrisError('CONFLICT', `a project named ${project} already exists; import with merge or under another name`);
        const f = this.findingsPath(project), t = this.tasksPath(project);
        return withLock(f, () => withLock(t, () => apply(f, t)));
      }
      const stage = mkdtempSync(join(this.root, '.import-'));
      try {
        const result = apply(join(stage, FINDINGS_FILE), join(stage, TASKS_FILE));
        const body = summary.trim() ? summary : '# ' + project;
        writeFileAtomic(join(stage, SUMMARY_FILE), body.endsWith('\n') ? body : body + '\n');
        renameWithRetry(stage, dir);
        return result;
      } finally { rmSync(stage, { recursive: true, force: true }); }
    });
  }

  // ---- stats ----

  stats(): StoreStats {
    const projects = this.listProjects();
    const byStatus = Object.fromEntries(FINDING_STATUSES.map((s) => [s, 0])) as Record<FindingStatus, number>;
    const byType = Object.fromEntries([...FINDING_TYPES, 'untyped'].map((t) => [t, 0])) as Record<FindingType | 'untyped', number>;
    const byAge = { fresh: 0, recent: 0, weathering: 0, settled: 0 };
    let total = 0, pinned = 0, open = 0, done = 0;
    let oldest: string | undefined, newest: string | undefined;
    const now = this.now().getTime();
    for (const p of projects) {
      for (const f of this.getFindings(p)) {
        total++;
        byStatus[f.status]++;
        byType[f.type ?? 'untyped']++;
        if (f.pinned) pinned++;
        if (!oldest || f.created < oldest) oldest = f.created;
        if (!newest || f.created > newest) newest = f.created;
        const days = (now - Date.parse(`${f.created}T00:00:00`)) / 86_400_000;
        if (days < 30) byAge.fresh++; else if (days < 120) byAge.recent++; else if (days < 365) byAge.weathering++; else byAge.settled++;
      }
      for (const t of this.getTasks(p)) { if (t.done) done++; else open++; }
    }
    const sessions = this.listSessions();
    const review = this.reviewQueue().length;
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

  /** True when the index could not be stored on disk and is held in memory. */
  get indexInMemory(): boolean { return this.index.inMemory; }

  close(): void {
    this.index.close();
  }

  reindex(): void {
    this.index.reindex();
  }

  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    if (opts.project !== undefined) checkProject(opts.project);
    if (opts.type !== undefined && !FINDING_TYPES.includes(opts.type)) {
      throw new VerdigrisError('INVALID', `unknown finding type: ${opts.type}`);
    }
    const hits = this.index.search(query, opts);
    if (opts.links === false) return hits;
    // Linked files, and whether they changed, come from the findings files and Git.
    const projects = [...new Set(hits.filter((h) => h.kind === 'finding').map((h) => h.project))];
    for (const project of projects) {
      const linked = new Map(this.getFindings(project).filter((f) => f.paths?.length).map((f) => [f.id, f]));
      const mine = hits.filter((h) => h.kind === 'finding' && h.project === project && linked.has(h.id));
      if (!mine.length) continue;
      const stale = this.staleness(mine.map((h) => linked.get(h.id)!));
      for (const h of mine) {
        h.paths = linked.get(h.id)!.paths;
        if (stale.has(h.id)) h.stale = stale.get(h.id);
      }
    }
    return hits;
  }
}

export function openStore(root?: string, opts?: OpenStoreOptions): VerdigrisStore {
  return new VerdigrisStore(root, opts);
}
