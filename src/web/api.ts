// JSON API for the web viewer. Transport-free: the server parses the request
// and hands method, path, query and body here.

import type { Finding, FindingStatus, FindingType, Store, Task } from '../core/types.ts';
import { CONFIG_KEYS, MAX_SUGGESTIONS, type VerdigrisStore } from '../core/store.ts';
import { MAX_PATHS } from '../core/links.ts';
import { basename } from 'node:path';
import { scrubPaths } from '../cli/errors.ts';

export { scrubPaths };

// The concrete store: the API reaches every operation it offers.
type FullStore = Store & Omit<VerdigrisStore, 'root'>;

export const FINDING_TYPES: readonly FindingType[] = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
export const FINDING_STATUSES: readonly FindingStatus[] = ['active', 'superseded', 'retracted', 'contradicted'];

export interface ApiResult { status: number; body: unknown }

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const CONFIG_HELP: Record<string, string> = Object.fromEntries(Object.entries(CONFIG_KEYS).map(([k, v]) => [k, v.help]));

const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const HIDDEN: readonly FindingStatus[] = ['superseded', 'retracted'];

function bad(message: string): never { throw new ApiError(400, message); }

function obj(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('request body must be a JSON object');
  return body as Record<string, unknown>;
}

function str(o: Record<string, unknown>, key: string, required: true): string;
function str(o: Record<string, unknown>, key: string, required: false): string | undefined;
function str(o: Record<string, unknown>, key: string, required: boolean): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) bad(`${key} is required`);
    return undefined;
  }
  if (typeof v !== 'string') bad(`${key} must be a string`);
  if (required && !v.trim()) bad(`${key} must not be empty`);
  return v;
}

// Quote a value the caller sent, short enough to keep the message readable.
const quote = (v: unknown) => { const s = JSON.stringify(v) ?? String(v); return s.length > 60 ? s.slice(0, 59) + '…' : s; };

function projectName(v: string | null | undefined, required = false): string | undefined {
  if (v === null || v === undefined || v === '') {
    if (required) bad('project is required');
    return undefined;
  }
  if (!PROJECT_NAME.test(v)) bad(`project name ${quote(v)} is not valid: use up to 100 letters, digits, dots, dashes and underscores, starting with a letter or digit`);
  return v;
}

function findingType(v: unknown): FindingType | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !FINDING_TYPES.includes(v as FindingType)) bad(`type ${quote(v)} is not a finding type: use ${FINDING_TYPES.join(', ')}`);
  return v as FindingType;
}

function findingStatus(v: string | null): FindingStatus | undefined {
  if (!v) return undefined;
  if (!FINDING_STATUSES.includes(v as FindingStatus)) bad(`status ${quote(v)} is not a finding status: use ${FINDING_STATUSES.join(', ')}`);
  return v as FindingStatus;
}

function limitParam(v: string | null, fallback: number, max: number): number {
  if (v === null || v === '') return fallback;
  if (!/^\d+$/.test(v) || Number(v) < 1) bad(`limit must be a whole number from 1, not ${quote(v)}`);
  return Math.min(Number(v), max);
}

function requireProject(store: FullStore, name: string): void {
  if (!store.listProjects().includes(name)) throw new ApiError(404, `project not found: ${name}`);
}

export interface ProjectInfo {
  name: string; summary: string; findings: number; openTasks: number; doneTasks: number; pinned: number; review: number; archived?: boolean;
  repo?: string | null;   // the repository's folder name; its full path stays on the server
}

function projectInfo(store: FullStore, name: string): ProjectInfo {
  const all = store.getFindings(name);
  const tasks = store.getTasks(name);
  const done = tasks.filter((t) => t.done).length;
  let summary = '';
  try { summary = store.getSummary(name) ?? ''; } catch { /* unreadable */ }
  const live = all.filter((f) => !HIDDEN.includes(f.status));
  const repo = store.repoFor(name);
  return {
    name, summary, findings: live.length, openTasks: tasks.length - done, doneTasks: done,
    pinned: live.filter((f) => f.pinned).length,
    review: store.reviewQueue(name).length,
    repo: repo ? basename(repo) : null,
  };
}

function projects(store: FullStore, archived: boolean): ProjectInfo[] {
  if (archived) return store.listArchived().map((name) => ({ name, summary: '', findings: 0, openTasks: 0, doneTasks: 0, pinned: 0, review: 0, archived: true }));
  return store.listProjects().map((name) => projectInfo(store, name));
}

function pathList(v: unknown): string[] {
  if (!Array.isArray(v)) bad('paths must be a list of text');
  if ((v as unknown[]).length > MAX_PATHS) bad(`paths lists at most ${MAX_PATHS} entries`);
  if ((v as unknown[]).some((p) => typeof p !== 'string')) bad('paths must be a list of text');
  return v as string[];
}

function bool(o: Record<string, unknown>, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') bad(`${key} must be true or false`);
  return v;
}

// Findings whose linked files changed since their commit carry stale.
function withStale<T extends Finding>(store: FullStore, list: T[]): T[] {
  const stale = store.staleness(list);
  return stale.size ? list.map((f) => (stale.has(f.id) ? { ...f, stale: stale.get(f.id) } : f)) : list;
}

function listFindings(store: FullStore, q: URLSearchParams): Finding[] | (Finding & { score: number })[] {
  const project = projectName(q.get('project'));
  const type = findingType(q.get('type'));
  const status = findingStatus(q.get('status'));
  const history = q.get('history') === '1' || q.get('history') === 'true';
  const text = (q.get('q') ?? '').trim();
  if (project) requireProject(store, project);

  if (text) {
    const limit = limitParam(q.get('limit'), 50, 200);
    // Ask for more than needed: docs and tasks also match and are dropped here.
    const hits = store.search(text, { project, type, status, includeHistory: history, limit: Math.min(200, limit * 3) })
      .filter((h) => h.kind === 'finding');
    const cache = new Map<string, Map<string, Finding>>();
    const out: (Finding & { score: number })[] = [];
    for (const h of hits) {
      let byId = cache.get(h.project);
      if (!byId) cache.set(h.project, (byId = new Map(store.getFindings(h.project).map((f) => [f.id, f]))));
      const f = byId.get(h.id);
      if (f) out.push({ ...f, score: h.score });
      if (out.length >= limit) break;
    }
    return withStale(store, out);
  }

  const limit = limitParam(q.get('limit'), 500, 5000);
  const names = project ? [project] : store.listProjects();
  const all = names.flatMap((p) => store.getFindings(p))
    .filter((f) => (status ? f.status === status : history || !HIDDEN.includes(f.status)))
    .filter((f) => !type || f.type === type);
  // Newest first, keeping file order within a day.
  const indexed = all.map((f, i) => ({ f, i }));
  indexed.sort((a, b) => b.f.created.localeCompare(a.f.created) || b.i - a.i);
  return withStale(store, indexed.slice(0, limit).map((x) => x.f));
}

function listTasks(store: FullStore, q: URLSearchParams): Task[] {
  const project = projectName(q.get('project'));
  if (project) { requireProject(store, project); return store.getTasks(project); }
  return store.listProjects().flatMap((p) => store.getTasks(p));
}

function segments(pathname: string): string[] {
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  try {
    return parts.map((p) => decodeURIComponent(p));
  } catch {
    bad('the request path has a malformed percent-encoding');
  }
}

type Handler = (store: FullStore, params: string[], query: URLSearchParams, body: unknown) => ApiResult;
interface Route { method: string; pattern: string[]; handler: Handler }

const ok = (body: unknown, status = 200): ApiResult => ({ status, body });

const routes: Route[] = [
  { method: 'GET', pattern: ['projects'], handler: (s, _p, q) => ok(projects(s, q.get('archived') === '1')) },
  {
    method: 'POST', pattern: ['projects'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const name = projectName(str(b, 'name', true), true)!;
      if (s.listProjects().includes(name)) throw new ApiError(409, `a project named ${name} already exists`);
      s.addProject(name, str(b, 'summary', false) || undefined);
      return ok(projectInfo(s, name), 201);
    },
  },
  {
    method: 'POST', pattern: ['projects', 'import'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const as = projectName(str(b, 'as', false));
      return ok(s.importProject(b.data, { as, merge: bool(b, 'merge') ?? false }), 201);
    },
  },
  {
    method: 'PATCH', pattern: ['projects', ':project'], handler: (s, [project], _q, body) => {
      const b = obj(body);
      let name = project!;
      if (!('summary' in b) && !('name' in b)) bad('nothing to change: give summary and/or name');
      if ('summary' in b) {
        const summary = b.summary;
        if (typeof summary !== 'string') bad('summary must be a string');
        s.setSummary(name, summary);
      }
      if ('name' in b) {
        const to = projectName(str(b, 'name', true), true)!;
        s.renameProject(name, to);
        name = to;
      }
      return ok(projectInfo(s, name));
    },
  },
  {
    method: 'DELETE', pattern: ['projects', ':project'], handler: (s, [project], _q, body) => {
      if (str(obj(body), 'confirm', true) !== project) bad('confirm must repeat the project name');
      return ok(s.deleteProject(project!));
    },
  },
  { method: 'POST', pattern: ['projects', ':project', 'archive'], handler: (s, [project]) => { s.archiveProject(project!); return ok({ ok: true }); } },
  { method: 'POST', pattern: ['projects', ':project', 'unarchive'], handler: (s, [project]) => { s.unarchiveProject(project!); return ok({ ok: true }); } },
  { method: 'GET', pattern: ['projects', ':project', 'export'], handler: (s, [project]) => ok(s.exportProject(project!)) },
  {
    method: 'GET', pattern: ['findings', ':project', ':id'], handler: (s, [project, id]) => {
      const h = s.findingHistory(project!, id!);
      const stale = s.staleness([h.finding]).get(h.finding.id);
      return ok(stale ? { ...h, stale } : h);
    },
  },
  { method: 'DELETE', pattern: ['findings', ':project', ':id'], handler: (s, [project, id]) => ok(s.removeFinding(project!, id!)) },
  {
    method: 'POST', pattern: ['findings', ':project', ':id', 'pin'], handler: (s, [project, id], _q, body) =>
      ok(s.setPinned(project!, id!, bool(obj(body), 'pinned') ?? true)),
  },
  { method: 'POST', pattern: ['findings', ':project', ':id', 'reinstate'], handler: (s, [project, id]) => ok(s.reinstate(project!, id!)) },
  {
    method: 'GET', pattern: ['review'], handler: (s, _p, q) => {
      const project = projectName(q.get('project'));
      if (project) requireProject(s, project);
      return ok(s.reviewQueue(project));
    },
  },
  {
    method: 'POST', pattern: ['review', ':project', ':id'], handler: (s, [project, id], _q, body) => {
      const b = obj(body);
      const decision = str(b, 'decision', true);
      if (decision !== 'approve' && decision !== 'reject') bad('decision must be approve or reject');
      return ok(s.resolveReview(project!, id!, decision, str(b, 'reason', false)));
    },
  },
  {
    method: 'PATCH', pattern: ['tasks', ':project', ':id'], handler: (s, [project, id], _q, body) => {
      const b = obj(body);
      const patch: { text?: string; done?: boolean } = {};
      if ('text' in b) patch.text = str(b, 'text', true);
      if ('done' in b) patch.done = bool(b, 'done');
      if (patch.text === undefined && patch.done === undefined) bad('nothing to change: give text and/or done');
      return ok(s.updateTask(project!, id!, patch));
    },
  },
  { method: 'DELETE', pattern: ['tasks', ':project', ':id'], handler: (s, [project, id]) => ok(s.removeTask(project!, id!)) },
  {
    method: 'POST', pattern: ['tasks', ':project', ':id', 'move'], handler: (s, [project, id], _q, body) => {
      const position = obj(body).position;
      if (typeof position !== 'number' || !Number.isInteger(position) || position < 0) bad('position must be a whole number from 0');
      return ok(s.moveTask(project!, id!, position));
    },
  },
  {
    method: 'GET', pattern: ['sessions'], handler: (s, _p, q) => {
      const project = projectName(q.get('project'));
      return ok(s.listSessions().filter((x) => !project || x.project === project).slice(0, limitParam(q.get('limit'), 100, 1000)));
    },
  },
  { method: 'GET', pattern: ['stats'], handler: (s) => ok(s.stats()) },
  { method: 'GET', pattern: ['config'], handler: (s) => ok({ values: s.config(), keys: CONFIG_HELP }) },
  {
    method: 'PATCH', pattern: ['config'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const keys = Object.keys(b);
      if (!keys.length) bad('nothing to change: send at least one config key');
      // Validate everything before writing anything.
      for (const k of keys) if (b[k] !== null && !(k in CONFIG_HELP)) bad(`unknown config key: ${k}`);
      let values = s.config();
      for (const k of keys) values = s.setConfig(k, b[k] === null ? undefined : b[k]);
      return ok({ values, keys: CONFIG_HELP });
    },
  },
  { method: 'GET', pattern: ['trash'], handler: (s) => ok(s.listTrash()) },
  { method: 'POST', pattern: ['trash', ':id', 'restore'], handler: (s, [id]) => ok(s.restoreTrash(id!)) },
  { method: 'DELETE', pattern: ['trash'], handler: (s) => ok({ deleted: s.emptyTrash() }) },
  { method: 'POST', pattern: ['prune'], handler: (s) => ok(s.prune()) },
  { method: 'POST', pattern: ['maintain'], handler: (s, _p, _q, body) => ok(s.maintain({ apply: bool(obj(body), 'apply') ?? false })) },
  { method: 'GET', pattern: ['findings'], handler: (s, _p, q) => ok(listFindings(s, q)) },
  {
    method: 'POST', pattern: ['findings'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const project = projectName(str(b, 'project', true), true)!;
      const text = str(b, 'text', true);
      const type = findingType(b.type);
      const supersedes = str(b, 'supersedes', false);
      const commit = str(b, 'commit', false);
      return ok(s.addFinding(project, text, { type, source: 'web', force: bool(b, 'force') ?? false, ...(supersedes ? { supersedes } : {}), ...(b.paths !== undefined ? { paths: pathList(b.paths) } : {}), ...(commit ? { commit } : {}) }), 201);
    },
  },
  {
    // Findings for review: they stay out of search until approved.
    method: 'POST', pattern: ['suggestions'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const project = projectName(str(b, 'project', true), true)!;
      if (!Array.isArray(b.suggestions)) bad('suggestions must be a list of {text, type?}');
      if ((b.suggestions as unknown[]).length > MAX_SUGGESTIONS) bad(`suggestions lists at most ${MAX_SUGGESTIONS} entries`);
      const list = (b.suggestions as unknown[]).map((x, i) => {
        if (!x || typeof x !== 'object' || Array.isArray(x)) bad(`suggestion ${i + 1} must be an object`);
        const o = x as Record<string, unknown>;
        return { text: str(o, 'text', true), type: findingType(o.type) };
      });
      return ok(s.suggestFindings(list, { project, source: 'web' }), 201);
    },
  },
  {
    method: 'PATCH', pattern: ['findings', ':project', ':id'], handler: (s, [project, id], _q, body) => {
      const b = obj(body);
      const patch: { text?: string; type?: FindingType | null; paths?: string[] | null; commit?: string } = {};
      if ('text' in b) patch.text = str(b, 'text', true);
      if ('type' in b) patch.type = b.type === null || b.type === '' ? null : findingType(b.type)!;
      if ('paths' in b) patch.paths = b.paths === null ? null : pathList(b.paths);
      if ('commit' in b) patch.commit = str(b, 'commit', true);
      if (!Object.keys(patch).length) bad('nothing to change: give text, type, paths and/or commit');
      return ok(s.updateFinding(project!, id!, patch));
    },
  },
  {
    method: 'POST', pattern: ['findings', ':project', ':id', 'supersede'], handler: (s, [project, id], _q, body) => {
      s.supersede(project!, id!, str(obj(body), 'byId', true));
      return ok({ ok: true });
    },
  },
  {
    method: 'POST', pattern: ['findings', ':project', ':id', 'retract'], handler: (s, [project, id], _q, body) => {
      s.retract(project!, id!, str(obj(body), 'reason', true));
      return ok({ ok: true });
    },
  },
  {
    method: 'POST', pattern: ['findings', ':project', ':id', 'contradict'], handler: (s, [project, id], _q, body) => {
      const b = obj(body);
      s.contradict(project!, id!, str(b, 'otherId', true), str(b, 'reason', true));
      return ok({ ok: true });
    },
  },
  { method: 'GET', pattern: ['tasks'], handler: (s, _p, q) => ok(listTasks(s, q)) },
  {
    method: 'POST', pattern: ['tasks'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      return ok(s.addTask(projectName(str(b, 'project', true), true)!, str(b, 'text', true)), 201);
    },
  },
  {
    method: 'POST', pattern: ['tasks', ':project', ':id', 'done'], handler: (s, [project, id]) => {
      s.completeTask(project!, id!);
      return ok({ ok: true });
    },
  },
  { method: 'GET', pattern: ['graph'], handler: (s) => ok(s.graph()) },
];

function match(pattern: string[], parts: string[]): string[] | undefined {
  if (pattern.length !== parts.length) return undefined;
  const params: string[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i]!;
    if (p.startsWith(':')) params.push(parts[i]!);
    else if (p !== parts[i]) return undefined;
  }
  return params;
}

// Store errors carry a code; anything else is an internal error whose details stay in the server.
function fromError(e: unknown): ApiResult {
  if (e instanceof ApiError) return { status: e.status, body: { error: e.message } };
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? scrubPaths(e.message) : 'internal error';
  if (e instanceof Error && e.name === 'VerdigrisError') {
    if (code === 'NOT_FOUND') return { status: 404, body: { error: message } };
    if (code === 'INVALID') return { status: 400, body: { error: message } };
    if (code === 'LOCKED') return { status: 409, body: { error: message } };
    if (code === 'CONFLICT') return { status: 409, body: { error: message, ...(e as { details?: object }).details } };
  }
  return { status: 500, body: { error: 'internal error' } };
}

// Method and path of every route, for the generated API reference.
export const API_ROUTES: readonly { method: string; path: string }[] = routes.map((r) => ({ method: r.method, path: '/api/' + r.pattern.join('/') }));

export function handleApi(store: FullStore, method: string, pathname: string, query: URLSearchParams, body: unknown): ApiResult {
  try {
    const parts = segments(pathname);
    let pathMatched = false;
    for (const r of routes) {
      const params = match(r.pattern, parts);
      if (!params) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      return r.handler(store, params, query, body);
    }
    if (pathMatched) throw new ApiError(405, 'method not allowed');
    throw new ApiError(404, 'no such endpoint');
  } catch (e) {
    return fromError(e);
  }
}
