// File access for the store: atomic writes, cross-process locks and line-preserving edits.

import {
  chmodSync, closeSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { VerdigrisError } from './validate.ts';

export function realOrNearest(p: string): string {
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

// Windows can temporarily deny replacement while another process is closing a handle.
export function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try { renameSync(from, to); return; } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || attempt >= 5 || !['EACCES', 'EPERM', 'EBUSY'].includes(code ?? '')) throw error;
      Atomics.wait(sleeper, 0, 0, 10 * (attempt + 1));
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
    renameWithRetry(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}

export const sleeper = new Int32Array(new SharedArrayBuffer(4));
export const HOST = hostname();

export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// A lock can be taken over only when its owner is provably gone: a dead pid on
// this host, or no sign of life for a long time from another host or a crash
// between creating the file and writing the token.
export function lockIsStale(content: string, ageMs: number): boolean {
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
      } catch { /* A lock may disappear or be temporarily unreadable. Retry within the deadline. */ }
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

export function readText(path: string): string | undefined {
  try { return readFileSync(path, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

// Line-preserving view of a file so untouched lines survive a rewrite byte for byte.
export interface Lines { lines: string[]; eol: string }

export function splitLines(content: string): Lines {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  return { lines: content.split(/\r?\n/), eol };
}

export function joinLines(l: Lines): string {
  return l.lines.join(l.eol);
}
