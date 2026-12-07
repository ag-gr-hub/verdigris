// Search scoring: age decay by finding type and FTS5 query terms.

import type { FindingType } from './types.ts';
import type { Variant } from './expand.ts';

// Half-life in days per finding type; undefined means no decay.
export const HALF_LIFE: Record<FindingType | 'untagged', number | undefined> = {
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
export function queryWords(query: string): string[] {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, 24);
}

export const matchTerm = (w: string) => (w.length >= 3 ? `"${w}"*` : `"${w}"`);

export function sanitizeQuery(query: string): string {
  return queryWords(query).map(matchTerm).join(' OR ');
}

export const variantTerm = (v: Variant) => (v.phrase ? `"${v.text}"` : matchTerm(v.text));

// Share of the expanded score that comes from bm25; the rest is concept coverage.
export const SEARCH_TEXT_WEIGHT = 0.5;
