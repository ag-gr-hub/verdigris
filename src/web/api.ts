// JSON API for the web viewer. Transport-free: the server parses the request
// and hands method, path, query and body here.

import type { Finding, FindingStatus, FindingType, Store, Task } from '../core/types.js';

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

function projectName(v: string | null | undefined, required = false): string | undefined {
  if (v === null || v === undefined || v === '') {
    if (required) bad('project is required');
    return undefined;
  }
  if (!PROJECT_NAME.test(v)) bad('invalid project name');
  return v;
}

function findingType(v: unknown): FindingType | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !FINDING_TYPES.includes(v as FindingType)) bad('unknown finding type');
  return v as FindingType;
}

function findingStatus(v: string | null): FindingStatus | undefined {
  if (!v) return undefined;
  if (!FINDING_STATUSES.includes(v as FindingStatus)) bad('unknown status');
  return v as FindingStatus;
}

function limitParam(v: string | null, fallback: number, max: number): number {
  if (v === null || v === '') return fallback;
  if (!/^\d+$/.test(v) || Number(v) < 1) bad('limit must be a positive integer');
  return Math.min(Number(v), max);
}

function requireProject(store: Store, name: string): void {
  if (!store.listProjects().includes(name)) throw new ApiError(404, `project not found: ${name}`);
}

export interface ProjectInfo { name: string; summary: string; findings: number; openTasks: number; doneTasks: number }

function projects(store: Store & { getSummary?(p: string): string | undefined }): ProjectInfo[] {
  return store.listProjects().map((name) => {
    const findings = store.getFindings(name).filter((f) => !HIDDEN.includes(f.status)).length;
    const tasks = store.getTasks(name);
    const done = tasks.filter((t) => t.done).length;
    let summary = '';
    try { summary = store.getSummary?.(name) ?? ''; } catch { /* unreadable */ }
    return { name, summary, findings, openTasks: tasks.length - done, doneTasks: done };
  });
}

function listFindings(store: Store, q: URLSearchParams): Finding[] | (Finding & { score: number })[] {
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
    return out;
  }

  const limit = limitParam(q.get('limit'), 500, 5000);
  const names = project ? [project] : store.listProjects();
  const all = names.flatMap((p) => store.getFindings(p))
    .filter((f) => (status ? f.status === status : history || !HIDDEN.includes(f.status)))
    .filter((f) => !type || f.type === type);
  // Newest first, keeping file order within a day.
  const indexed = all.map((f, i) => ({ f, i }));
  indexed.sort((a, b) => b.f.created.localeCompare(a.f.created) || b.i - a.i);
  return indexed.slice(0, limit).map((x) => x.f);
}

function listTasks(store: Store, q: URLSearchParams): Task[] {
  const project = projectName(q.get('project'));
  if (project) { requireProject(store, project); return store.getTasks(project); }
  return store.listProjects().flatMap((p) => store.getTasks(p));
}

function segments(pathname: string): string[] {
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  try {
    return parts.map((p) => decodeURIComponent(p));
  } catch {
    bad('malformed path');
  }
}

type Handler = (store: Store, params: string[], query: URLSearchParams, body: unknown) => ApiResult;
interface Route { method: string; pattern: string[]; handler: Handler }

const ok = (body: unknown, status = 200): ApiResult => ({ status, body });

const routes: Route[] = [
  { method: 'GET', pattern: ['projects'], handler: (s) => ok(projects(s)) },
  { method: 'GET', pattern: ['findings'], handler: (s, _p, q) => ok(listFindings(s, q)) },
  {
    method: 'POST', pattern: ['findings'], handler: (s, _p, _q, body) => {
      const b = obj(body);
      const project = projectName(str(b, 'project', true), true)!;
      const text = str(b, 'text', true);
      const type = findingType(b.type);
      return ok(s.addFinding(project, text, { type, source: 'web' }), 201);
    },
  },
  {
    method: 'PATCH', pattern: ['findings', ':project', ':id'], handler: (s, [project, id], _q, body) => {
      const b = obj(body);
      const patch: { text?: string; type?: FindingType | null } = {};
      if ('text' in b) patch.text = str(b, 'text', true);
      if ('type' in b) patch.type = b.type === null || b.type === '' ? null : findingType(b.type)!;
      if (!('text' in patch) && !('type' in patch)) bad('nothing to change: give text and/or type');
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
  }
  return { status: 500, body: { error: 'internal error' } };
}

export function scrubPaths(message: string): string {
  return message.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s'"`:,;)]+){2,}/g, '[path]');
}

export function handleApi(store: Store, method: string, pathname: string, query: URLSearchParams, body: unknown): ApiResult {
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
