import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, expandQuery, spelledOut, StemIndex, type Lexicon } from '../src/core/expand.ts';
import { evaluate, fixtureStore } from './relevance.ts';

test('edit distance counts a swap of neighbours as one edit and stops early', () => {
  assert.equal(editDistance('kafak', 'kafka'), 1);
  assert.equal(editDistance('timout', 'timeout'), 1);
  assert.equal(editDistance('ledgr', 'ledger'), 1);
  assert.equal(editDistance('abc', 'xyz', 1), 2, 'beyond the limit reports limit + 1');
});

test('typos map to the store stems they were aiming at, and short or distant words do not', () => {
  const stems = new StemIndex([
    { term: 'terraform', doc: 3 }, { term: 'translat', doc: 2 }, { term: 'idempot', doc: 1 },
    { term: 'webhook', doc: 4 }, { term: 'throw', doc: 9 }, { term: 'bucket', doc: 5 },
  ].map((r) => r));
  assert.deepEqual(stems.near('terrafrom'), ['terraform']);
  assert.deepEqual(stems.near('transalations'), ['translat']);
  assert.deepEqual(stems.near('idempotnt'), ['idempot']);
  assert.deepEqual(stems.near('webhok'), ['webhook']);
  assert.deepEqual(stems.near('throttling'), [], 'a short stem needs a close match');
  assert.deepEqual(stems.near('buc'), [], 'words under four letters are not guessed at');
});

test('abbreviations are read from the way the store spells them out', () => {
  assert.deepEqual(spelledOut('Dead letter queue (DLQ) messages are replayed.', 'dlq'), ['dead letter queue']);
  assert.deepEqual(spelledOut('Kubernetes (k8s) pods need limits.', 'k8s'), ['kubernetes']);
  assert.deepEqual(spelledOut('The SLA (service level agreement) is five minutes.', 'sla'), ['service level agreement']);
  assert.deepEqual(spelledOut('Our tool (beta) is new.', 'beta'), [], 'brackets that are not an abbreviation teach nothing');
});

test('expansion keeps only variants the store uses, weighted below the word itself', () => {
  const words = new Set(['database', 'kubernetes', 'terraform', 'dead', 'letter', 'queue']);
  const lexicon: Lexicon = {
    known: (w) => [...words].some((x) => x.startsWith(w)),
    near: (w) => (w === 'terrafrom' ? ['terraform'] : []),
    abbreviationsOf: (w) => (w === 'dlq' ? ['dead letter queue'] : []),
  };
  const [db, dlq, typo, plain] = expandQuery(['db', 'dlq', 'terrafrom', 'zebra'], lexicon);
  assert.deepEqual(db!.variants, [{ text: 'db', weight: 1, phrase: false }, { text: 'database', weight: 0.8, phrase: false }]);
  assert.deepEqual(dlq!.variants.map((v) => [v.text, v.weight, v.phrase]), [['dlq', 1, false], ['dead letter queue', 0.9, true]]);
  assert.deepEqual(typo!.variants.map((v) => [v.text, v.weight]), [['terrafrom', 1], ['terraform', 0.7]]);
  assert.deepEqual(plain!.variants.map((v) => v.text), ['zebra'], 'an unknown word with nothing close stays as it is');
});

const fx = fixtureStore();
after(() => fx.close());

test('on the relevance fixture, expansion beats exact matching and keeps keyword queries as good', () => {
  const exact = evaluate(fx.store, fx.keyOf, false);
  const expanded = evaluate(fx.store, fx.keyOf, true);
  assert.ok(expanded.mrr >= exact.mrr + 0.05, `MRR ${exact.mrr.toFixed(3)} → ${expanded.mrr.toFixed(3)}`);
  assert.ok(expanded.ndcg >= exact.ndcg + 0.05, `nDCG ${exact.ndcg.toFixed(3)} → ${expanded.ndcg.toFixed(3)}`);
  assert.ok(expanded.mrr >= 0.95, `MRR ${expanded.mrr.toFixed(3)}`);
  const kw = (q: { kind: string }) => q.kind === 'keyword';
  assert.ok(evaluate(fx.store, fx.keyOf, true, kw).mrr >= evaluate(fx.store, fx.keyOf, false, kw).mrr);
  const typo = (q: { kind: string }) => q.kind === 'typo';
  assert.ok(evaluate(fx.store, fx.keyOf, true, typo).mrr >= 0.95);
});

test('the best hit still scores 1, and exact search finds nothing for a pure typo', () => {
  const hits = fx.store.search('terrafrom state');
  assert.equal(hits[0]!.score, 1);
  assert.ok(hits.every((h) => h.score > 0 && h.score <= 1));
  assert.deepEqual(fx.store.search('idempotnt webhok', { expand: false }), []);
  assert.ok(fx.store.search('idempotnt webhok').length > 0);
});
