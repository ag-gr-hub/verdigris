import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteKey, parseNotes } from '../src/core/markdown.ts';

const pick = (r: ReturnType<typeof parseNotes>) => r.items.map(({ kind, text, type, created, done }) => ({ kind, text, ...(type ? { type } : {}), created, ...(done !== undefined ? { done } : {}) }));

test('plain notes: list items, paragraphs, checkboxes, and headings that set date or type', () => {
  const r = parseNotes([
    '---',
    'title: ignored front matter',
    '---',
    '# Billing notes',
    '',
    'The ledger is the source of truth for balances.',
    'This sentence continues the paragraph.',
    '',
    '## Pitfalls',
    '',
    '- Stripe retries webhooks for three days',
    '  so handlers must be idempotent.',
    '  - nested detail joins the parent',
    '* [decision] Store money as integer cents',
    '',
    '## 2026-03-04',
    '',
    '1. Bug: rounding drops a cent on refunds',
    '- 2026-02-01: Reconcile at 02:00 UTC, see [the runbook](https://example.com/run)',
    '- [ ] Write the settlement runbook',
    '- [x] Move cron to UTC',
    '',
    '```sh',
    '- not an item, inside code',
    '```',
    '| a | b |',
    '<!-- a comment',
    'spanning lines -->',
    '## Decisions',
    '- Use one bucket per environment',
  ].join('\n'), '2026-01-15');
  assert.equal(r.format, 'markdown');
  assert.equal(r.withdrawn, 0);
  assert.deepEqual(pick(r), [
    { kind: 'finding', text: 'The ledger is the source of truth for balances. This sentence continues the paragraph.', created: '2026-01-15' },
    { kind: 'finding', text: 'Stripe retries webhooks for three days so handlers must be idempotent. nested detail joins the parent', type: 'pitfall', created: '2026-01-15' },
    { kind: 'finding', text: 'Store money as integer cents', type: 'decision', created: '2026-01-15' },
    { kind: 'finding', text: 'rounding drops a cent on refunds', type: 'bug', created: '2026-03-04' },
    { kind: 'finding', text: 'Reconcile at 02:00 UTC, see the runbook (https://example.com/run)', created: '2026-02-01' },
    { kind: 'task', text: 'Write the settlement runbook', created: '2026-03-04', done: false },
    { kind: 'task', text: 'Move cron to UTC', created: '2026-03-04', done: true },
    { kind: 'finding', text: 'Use one bucket per environment', type: 'decision', created: '2026-03-04' },
  ]);
  assert.deepEqual(r.items.map((i) => i.line), [6, 11, 14, 18, 19, 20, 21, 30]);
});

test('findings files: date headings, typed bullets with id comments, withdrawn entries left out', () => {
  const r = parseNotes([
    '# ingest findings',
    '',
    '## 2026-02-10',
    '',
    '- [pitfall] Rebalancing pauses all partitions <!-- fid:1a2b3c4d -->',
    '  <!-- source: session 12 -->',
    '- [pattern] Commit offsets after the write succeeds <!-- fid:2b3c4d5e -->',
    '- [decision] Use at-most-once delivery <!-- fid:3c4d5e6f status:superseded -->',
    '- ~~Old consumer group name is ingest-v1~~',
    '',
    '## 2026-02-11',
    '',
    '- Partition count is 12 <!-- fid:4d5e6f70 -->',
    '  <!-- phren:status "retracted" -->',
    '<details>',
    '<summary>Archived</summary>',
    '',
    '- [bug] Archived entry one <!-- fid:5e6f7081 -->',
    '- [bug] Archived entry two <!-- fid:6f708192 -->',
    '</details>',
  ].join('\n'), '2026-12-01');
  assert.equal(r.format, 'findings');
  assert.deepEqual(pick(r), [
    { kind: 'finding', text: 'Rebalancing pauses all partitions', type: 'pitfall', created: '2026-02-10' },
    { kind: 'finding', text: 'Commit offsets after the write succeeds', type: 'pattern', created: '2026-02-10' },
  ]);
  assert.deepEqual(r.items.map((i) => i.ref), ['1a2b3c4d', '2b3c4d5e']);
  assert.equal(r.withdrawn, 5);
});

test('invalid dates fall back and keys ignore case, spacing and closing punctuation', () => {
  const r = parseNotes('## 2026-02-30\n\n- 2026-13-01: not a date prefix\n', '2026-01-01');
  assert.deepEqual(pick(r), [{ kind: 'finding', text: '2026-13-01: not a date prefix', created: '2026-01-01' }]);
  assert.equal(noteKey('  Use   Cents. '), noteKey('use cents'));
});

test('a scoped tag such as [context: billing] sets the type and drops the scope', () => {
  const r = parseNotes([
    '## 2026-11-27',
    '',
    '- [context: billing] Draft lines keep no link to their work entries. <!-- fid:a4f5f35c --> <!-- phren:status "active" -->',
    '- [pitfall: billing] Connections must be closed. <!-- fid:a281f959 -->',
    '- [idea: billing] Not a type, so the tag stays. <!-- fid:a281f95a -->',
  ].join('\n'), '2026-01-01');
  assert.deepEqual(r.items.map(i => [i.type, i.text]), [
    ['context', 'Draft lines keep no link to their work entries.'],
    ['pitfall', 'Connections must be closed.'],
    [undefined, '[idea: billing] Not a type, so the tag stays.'],
  ]);
});

test('phren digest blocks are skipped, and an unterminated marker hides only itself', () => {
  const texts = (lines: string[]) => parseNotes(lines.join('\n'), '2026-01-01').items.map((i) => i.text);
  assert.deepEqual(texts([
    '# Findings',
    '',
    '<!-- phren:now:start generated 2026-05-01 -->',
    '## Now',
    '',
    '3 findings, archived on 2026-04-30. Newest: the parser drops tabs.',
    '- a digest bullet that restates others',
    '<!-- phren:now:end -->',
    '',
    '- Cache keys include the locale',
    '',
    '<!-- phren:knows:start',
    'multi-line marker -->',
    'What this project knows: a generated paragraph.',
    '<!-- phren:knows:end -->',
    '',
    '- Retry uploads at most twice',
  ]), ['Cache keys include the locale', 'Retry uploads at most twice']);
  // A start with no end, or an end for the other kind, does not swallow what follows.
  assert.deepEqual(texts([
    '<!-- phren:now:start -->',
    '- First real finding',
    '<!-- phren:knows:end -->',
    '',
    'A summary paragraph that stays.',
    '<!-- phren:knows:start',
  ]), ['First real finding', 'A summary paragraph that stays.']);
});
