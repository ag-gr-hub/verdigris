// Identifiers, names, dates and text limits shared by the store and its files.

import { createHash, randomBytes } from 'node:crypto';
import type { FindingStatus, FindingType } from './types.ts';

export const FINDING_TYPES: readonly FindingType[] = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
export const FINDING_STATUSES: readonly FindingStatus[] = ['active', 'superseded', 'retracted', 'contradicted'];

export class VerdigrisError extends Error {
  code: 'NOT_FOUND' | 'INVALID' | 'LOCKED' | 'CONFLICT';
  details?: Record<string, unknown>;  // safe to show: ids and finding text, never paths
  constructor(code: VerdigrisError['code'], message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'VerdigrisError';
    this.code = code;
    if (details) this.details = details;
  }
}

export function newId(prefix: 'f' | 't' | 's' | 'x', taken?: Set<string>): string {
  for (;;) {
    const id = prefix + randomBytes(4).toString('hex');
    if (!taken || !taken.has(id)) return id;
  }
}

export function stableId(prefix: string, ...parts: string[]): string {
  return prefix + createHash('sha1').update(parts.join('\0')).digest('hex').slice(0, 8);
}

export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function validProjectName(name: string, platform = process.platform): boolean {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)) return false;
  return platform !== 'win32' || (!name.endsWith('.') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name));
}

export function checkProject(name: string): void {
  if (!validProjectName(name)) throw new VerdigrisError('INVALID', `invalid project name: ${JSON.stringify(name)}`);
}

export const MAX_TEXT = 8000;
export const MAX_SUGGESTIONS = 20;

// Two texts that differ only in case, spacing or closing punctuation say the same thing.
export function normalText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s.!;:,]+$/, '');
}
export function sameText(a: string, b: string): boolean {
  return normalText(a) === normalText(b);
}

export function checkLength(text: string, what: string): void {
  if (text.length > MAX_TEXT) {
    throw new VerdigrisError('INVALID', `${what} is ${text.length} characters, the limit is ${MAX_TEXT}`);
  }
}

// Single line, and nothing that could close our metadata comment early.
export function cleanText(text: string, what = 'text'): string {
  const t = text.replace(/\s+/g, ' ').replace(/<!--/g, '<! --').replace(/-->/g, '-- >').trim();
  if (!t) throw new VerdigrisError('INVALID', `${what} is empty`);
  checkLength(t, what);
  return t;
}


export const ID_PATTERN = { f: /^f[0-9a-f]{8}$/, t: /^t[0-9a-f]{8}$/ };
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
