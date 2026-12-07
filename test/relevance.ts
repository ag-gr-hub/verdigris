// Relevance evaluation over test/fixtures/relevance.json, shared by the benchmark
// and the regression test. Every finding gets the same date so age plays no part.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type VerdigrisStore } from '../src/core/store.ts';
import type { FindingType } from '../src/core/types.ts';

interface Fixture {
  findings: { key: string; project: string; type: FindingType; text: string }[];
  queries: { query: string; kind: string; split: 'dev' | 'held-out'; relevant: Record<string, number> }[];
}

export const fixture: Fixture = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/relevance.json'), 'utf8'));

export function fixtureStore(): { store: VerdigrisStore; keyOf: Map<string, string>; close: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'vg-relevance-'));
  const store = openStore(root, { now: () => new Date('2026-06-01T12:00:00Z') });
  const keyOf = new Map<string, string>();
  for (const f of fixture.findings) {
    if (!store.listProjects().includes(f.project)) store.addProject(f.project);
    keyOf.set(store.addFinding(f.project, f.text, { type: f.type }).id, f.key);
  }
  return { store, keyOf, close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

export interface Scores { mrr: number; ndcg: number; recall5: number; top1: number; queries: number }

export function evaluate(store: VerdigrisStore, keyOf: Map<string, string>, expand: boolean, filter: (q: Fixture['queries'][number]) => boolean = () => true): Scores & { misses: string[] } {
  const qs = fixture.queries.filter(filter);
  const sum = { mrr: 0, ndcg: 0, recall5: 0, top1: 0 };
  const misses: string[] = [];
  for (const q of qs) {
    const ranked = store.search(q.query, { limit: 10, expand }).map((h) => keyOf.get(h.id) ?? h.id);
    const grade = (k: string) => q.relevant[k] ?? 0;
    const first = ranked.findIndex((k) => grade(k) > 0);
    sum.mrr += first < 0 ? 0 : 1 / (first + 1);
    sum.top1 += ranked.length && grade(ranked[0]!) === 2 ? 1 : 0;
    const dcg = ranked.reduce((s, k, i) => s + (2 ** grade(k) - 1) / Math.log2(i + 2), 0);
    const ideal = Object.values(q.relevant).sort((a, b) => b - a).slice(0, 10).reduce((s, g, i) => s + (2 ** g - 1) / Math.log2(i + 2), 0);
    sum.ndcg += dcg / ideal;
    const wanted = Object.keys(q.relevant);
    sum.recall5 += wanted.filter((k) => ranked.slice(0, 5).includes(k)).length / wanted.length;
    if (first !== 0) misses.push(`${q.query} → ${ranked.slice(0, 3).join(', ') || 'nothing'}`);
  }
  const n = qs.length || 1;
  return { mrr: sum.mrr / n, ndcg: sum.ndcg / n, recall5: sum.recall5 / n, top1: sum.top1 / n, queries: qs.length, misses };
}
