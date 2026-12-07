// Search relevance on a fixed fixture, with and without query expansion. Not part of npm test.
// Run: node --no-warnings --experimental-strip-types test/bench.relevance.ts [--misses]

import { evaluate, fixture, fixtureStore } from './relevance.ts';

const { store, keyOf, close } = fixtureStore();
const showMisses = process.argv.includes('--misses');
try {
  const groups: [string, (q: (typeof fixture.queries)[number]) => boolean][] = [
    ['all', () => true],
    ['dev', (q) => q.split === 'dev'],
    ['held-out', (q) => q.split === 'held-out'],
    ...[...new Set(fixture.queries.map((q) => q.kind))].map((k): [string, (q: (typeof fixture.queries)[number]) => boolean] => [k, (q) => q.kind === k]),
  ];
  const f = (n: number) => n.toFixed(3);
  console.log(`${fixture.findings.length} findings, ${fixture.queries.length} queries\n`);
  console.log('group          n   MRR@10         nDCG@10        Recall@5       Top-1');
  console.log('                   exact  expand  exact  expand  exact  expand  exact  expand');
  for (const [name, filter] of groups) {
    const a = evaluate(store, keyOf, false, filter);
    const b = evaluate(store, keyOf, true, filter);
    console.log(`${name.padEnd(13)} ${String(a.queries).padStart(2)}   ${f(a.mrr)}  ${f(b.mrr)}   ${f(a.ndcg)}  ${f(b.ndcg)}   ${f(a.recall5)}  ${f(b.recall5)}   ${f(a.top1)}  ${f(b.top1)}`);
    if (showMisses && name === 'all') {
      console.log('\nexact misses:\n  ' + a.misses.join('\n  '));
      console.log('expand misses:\n  ' + b.misses.join('\n  ') + '\n');
    }
  }
} finally {
  close();
}
