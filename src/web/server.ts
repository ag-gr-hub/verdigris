// Local web viewer: static UI plus the JSON API, bound to 127.0.0.1 only.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, watch, type FSWatcher } from 'node:fs';
import { dirname, extname, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { openStore } from '../core/store.ts';
import { handleApi } from './api.ts';

const BRAND_TOKENS = fileURLToPath(new URL('../../assets/brand/tokens.css', import.meta.url));

export interface WebOptions {
  port?: number;      // 0 picks a free port
  open?: boolean;     // open the default browser
  root?: string;      // store root, defaults to VERDIGRIS_HOME or ~/.verdigris
  uiDir?: string;     // static files, defaults to ./ui next to this module
}

export interface WebHandle { url: string; port: number; close(): Promise<void> }

export const BODY_LIMIT = 64 * 1024;
// A project export can be large; only the import endpoint accepts this much.
export const IMPORT_LIMIT = 8 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// Files the watcher should not report: the index, locks and temp files we write ourselves.
const IGNORED_CHANGE = /(^|[\\/])(\.git([\\/]|$)|\.index\.db)|\.lock$|\.tmp$/;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
    ...extra,
  });
  res.end(data);
}

function readBody(req: IncomingMessage, limit = BODY_LIMIT): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > limit) { reject(new HttpError(413, 'request body too large')); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'request body too large'));
        req.pause();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: 'ignore', detached: true });
    child.on('error', () => { /* no browser launcher; the URL is printed anyway */ });
    child.unref();
  } catch { /* ignore */ }
}

export async function startWeb(opts: WebOptions = {}): Promise<WebHandle> {
  const store = openStore(opts.root);
  const uiDir = opts.uiDir ?? fileURLToPath(new URL('./ui/', import.meta.url));
  const token = randomBytes(24).toString('base64url');
  const tokenDigest = digest(token);
  const streams = new Set<ServerResponse>();
  let port = 0;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  // Header only: a token in the URL would end up in history and logs.
  const tokenOk = (req: IncomingMessage): boolean => {
    let given = req.headers['x-verdigris-token'];
    if (Array.isArray(given)) given = given[0];
    return typeof given === 'string' && timingSafeEqual(digest(given), tokenDigest);
  };

  function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
    let rel: string;
    try { rel = decodeURIComponent(pathname); } catch { throw new HttpError(400, 'malformed path'); }
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some((s) => s === '..')) {
      throw new HttpError(404, 'not found');
    }
    if (rel === '/' || rel === '') rel = '/index.html';
    let file: string;
    let base: string;
    try {
      base = realpathSync(uiDir);
      // The build copies the brand tokens next to the UI; from the sources they are
      // served straight from assets/brand.
      if (rel === '/tokens.css' && !existsSync(join(base, 'tokens.css')) && existsSync(BRAND_TOKENS)) {
        base = realpathSync(dirname(BRAND_TOKENS));
      }
      file = realpathSync(join(base, rel));
    } catch { throw new HttpError(404, 'not found'); }
    const r = relative(base, file);
    if (!r || r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r)) throw new HttpError(404, 'not found');
    if (!statSync(file).isFile()) throw new HttpError(404, 'not found');
    const data = readFileSync(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  function openEvents(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    streams.add(res);
    req.on('close', () => streams.delete(res));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!allowedHosts().has(req.headers.host ?? '')) throw new HttpError(403, 'host not allowed');
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/api') {
      serveStatic(req, res, url.pathname);
      return;
    }
    if (!tokenOk(req)) throw new HttpError(401, 'missing or invalid token: open the URL printed by vg web');

    const method = req.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/api/events') { openEvents(req, res); return; }

    let body: unknown;
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE' || method === 'PUT') {
      const origin = req.headers.origin;
      if (origin !== undefined && !allowedOrigins().has(origin)) throw new HttpError(403, 'origin not allowed');
      const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      const raw = await readBody(req, method === 'POST' && url.pathname === '/api/projects/import' ? IMPORT_LIMIT : BODY_LIMIT);
      // An action with an empty body (archive, restore) needs no content type.
      if ((raw || type) && type !== 'application/json') throw new HttpError(415, 'content type must be application/json');
      if (raw.trim()) {
        try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'invalid JSON'); }
      } else body = {};
    }
    const result = handleApi(store, method, url.pathname, url.searchParams, body);
    send(res, result.status, result.body, result.status === 405 ? { Allow: 'GET, POST, PATCH, DELETE' } : {});
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      const message = e instanceof HttpError ? e.message : 'internal error';
      if (res.headersSent) { res.destroy(); return; }
      send(res, status, { error: message }, status === 413 ? { Connection: 'close' } : {});
      if (status === 413) req.destroy();
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  port = (server.address() as { port: number }).port;

  // Change notifications for open pages, debounced.
  // Watch the store root and each folder directly under it: projects, .sessions, .trash
  // and .archive. Node's recursive watch on Linux follows file inodes, so it misses files
  // the store replaces by renaming a temporary file over them; folder watches see those.
  const watchers = new Map<string, FSWatcher>();
  let timer: NodeJS.Timeout | undefined;
  const notify = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const s of streams) s.write('data: changed\n\n'); }, 200);
  };
  const startWatching = () => {
    let dirs: string[] = [];
    try {
      dirs = [store.root, ...readdirSync(store.root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== '.git').map((e) => join(store.root, e.name))];
    } catch { /* the store may not exist yet, or may be replaced; try again shortly */ }
    for (const [dir, w] of watchers) if (!dirs.includes(dir)) { w.close(); watchers.delete(dir); }
    let added = false;
    for (const dir of dirs) {
      if (watchers.has(dir)) continue;
      try {
        const w = watch(dir, (_event, name) => {
          if (name && IGNORED_CHANGE.test(relative(store.root, join(dir, String(name))))) return;
          if (dir === store.root) startWatching();
          notify();
        });
        w.on('error', () => { w.close(); watchers.delete(dir); });
        watchers.set(dir, w);
        added = true;
      } catch { /* gone again before we could watch it */ }
    }
    if (added) notify(); // whatever happened before the watch started
  };
  startWatching();
  const rewatch = setInterval(startWatching, 1000);
  rewatch.unref();
  const heartbeat = setInterval(() => { for (const s of streams) s.write(': ping\n\n'); }, 25_000);
  heartbeat.unref();

  const url = `http://127.0.0.1:${port}/#t=${token}`;
  if (opts.open) openBrowser(url);

  return {
    url,
    port,
    close: () => new Promise<void>((resolve) => {
      clearInterval(heartbeat);
      clearInterval(rewatch);
      clearTimeout(timer);
      for (const w of watchers.values()) w.close();
      for (const s of streams) s.end();
      streams.clear();
      server.close(() => { store.close(); resolve(); });
      server.closeAllConnections();
    }),
  };
}
