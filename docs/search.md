# Search internals

Search runs locally against a SQLite FTS5 index kept in the store as `.index.db`. Nothing leaves the machine, and no model or network service is involved. This page explains how a query becomes a ranked list, so you can predict what will come first and tune what you record.

## The index

The index holds one row per finding, project summary and task, with its project, kind, type, status, date and pin. It is disposable: the Markdown files are the record. Before each search the store compares every project's file signatures with the ones it indexed, and re-reads only the projects that changed, so edits made by hand in an editor are searchable straight away. `vg reindex` rebuilds the whole index, and a newer version of Verdigris that changes the index layout rebuilds it on first use.

Words are matched by stem and by prefix: `settle` finds "settlement" and "settled". Two-letter words match exactly.

## From query to candidates

1. The query is lower-cased and split into words of two or more letters or digits, at most 24 of them. Punctuation is dropped, so a query cannot use FTS5 syntax by accident.
2. Each word becomes a *concept* with weighted variants:
   - the word itself, weight 1.0;
   - abbreviations the store spells out somewhere, such as "Dead letter queue (DLQ)" for `dlq` or "Kubernetes (k8s)" for `k8s`, weight 0.9;
   - synonyms from a small built-in table of engineering vocabulary, such as `db` and database or `auth` and login, weight 0.8, kept only when the store uses them;
   - for a word the store never uses, its closest words by shared trigrams and edit distance, weight 0.7, which catches typos such as `terrafrom`.
3. Every variant of every concept is searched at once, up to 48 terms joined with OR.
4. Superseded and retracted findings are left out unless you ask for history or a status. The project, type and status filters apply here.

`vg search --exact`, `exact: true` in the MCP tool and the prompt hook skip step 2 and search only the words typed.

## Ranking

Each candidate gets a text relevance from 0 to 1:

- **bm25**, the standard FTS5 relevance, divided by the best bm25 among the candidates, so the strongest match scores 1 whatever the size of the store;
- **coverage**: the share of the query's concepts the candidate holds, each concept weighted by how rare it is in the store (inverse document frequency) and by the weight of the best variant the candidate contains.

With expansion, relevance is half bm25 and half coverage. A finding that answers every word of a query beats one that repeats a single word many times. Without expansion, relevance is bm25 alone.

Relevance is then multiplied by the finding's age weight, unless the finding is pinned, and by 0.5 if it is contradicted. Summaries and tasks have no age. Results are sorted by score, with the ID breaking ties.

## Age weights

<!-- generated:decay-table -->
| Type | Suitable for | Half-life | Weight at 30 days | 1 year |
|---|---|---:|---:|---:|
| decision | A choice and the reason for it | No age penalty | 1.00 | 1.00 |
| pattern | A repeatable technique | 365 days | 0.94 | 0.50 |
| pitfall | A recurring trap | 365 days | 0.94 | 0.50 |
| workaround | A temporary escape hatch | 60 days | 0.71 | 0.05 |
| bug | A known defect | 30 days | 0.50 | 0.05 |
| context | Background likely to change | 30 days | 0.50 | 0.05 |
| Untyped | A general note | 120 days | 0.84 | 0.12 |
<!-- /generated:decay-table -->

The weight is `0.5 ^ (age in days / half-life)`, never below 0.05. Decisions have no half-life because the reason for a choice stays true until the choice changes; when it does, supersede the old decision. Pin a finding of any type to exempt it.

## The prompt hook

The prompt hook uses the same index with a stricter recipe, because a wrong snippet in a prompt costs more than a missing one:

- it drops common words, the store's `keywords.stop` list and words shorter than `keywords.minLength`, and keeps up to six of the most frequent remaining terms;
- snippets are ranked by how many distinct keyword roots they share with the prompt, then by score; with at least three roots, a snippet must share two;
- only snippets with the best overlap are kept, and they must clear both `hook.scoreFloor` and 65% of the best score among them; at most `hook.maxResults` are returned;
- the context it returns is capped at 1,500 characters.

[Hooks](hooks.md) covers registering it, and [configuration](configuration.md) the settings.

## Benchmarks

### Relevance

`test/bench.relevance.ts` scores ranking on a fixed set of findings and queries, each with known right answers, with and without expansion. The queries alternate between a dev split, used for tuning, and a held-out split that is only measured. The table reports a recorded run. To refresh it after a ranking change, run `node --no-warnings scripts/gen-reference.mjs --record-relevance`, then regenerate the reference.

<!-- generated:relevance -->
Measured with Node.js 22.23.4 and SQLite 3.53.4.

113 findings and 48 queries in `test/fixtures/relevance.json`.

| Queries | n | MRR@10 exact | MRR@10 expanded | nDCG@10 exact | nDCG@10 expanded | Top-1 exact | Top-1 expanded |
|---|---:|---:|---:|---:|---:|---:|---:|
| All | 48 | 0.887 | 0.990 | 0.891 | 0.983 | 0.833 | 0.979 |
| Dev split | 24 | 0.868 | 0.979 | 0.868 | 0.972 | 0.833 | 0.958 |
| Held-out split | 24 | 0.906 | 1.000 | 0.913 | 0.995 | 0.833 | 1.000 |
| Keyword | 12 | 1.000 | 1.000 | 0.992 | 0.991 | 1.000 | 1.000 |
| Synonym | 12 | 0.840 | 0.958 | 0.861 | 0.963 | 0.750 | 0.917 |
| Paraphrase | 9 | 0.944 | 1.000 | 0.917 | 0.978 | 0.889 | 1.000 |
| Abbreviation | 7 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| Typo | 8 | 0.625 | 1.000 | 0.658 | 0.995 | 0.500 | 1.000 |
<!-- /generated:relevance -->

MRR@10 is the mean reciprocal rank of the first right answer in the top ten. nDCG@10 also credits further right answers by position. Top-1 is the share of queries whose first result is right.

### Speed

`test/bench.core.ts` times the store on a synthetic store of 10,000 findings over 20 projects. One run on an 8-core x86-64 laptop under WSL2, with Node.js 22.23, on 2026-12-07:

| Operation | Time |
|---|---:|
| Full rebuild (`vg reindex`) | 161 ms |
| Cold search: open the index and run the first query | 59 ms |
| Warm search, 120 runs | p50 18 ms, p95 39 ms |
| `addFinding` | 2.8 ms |
| Search right after a write, including the index refresh | 20 ms |
| New process: import, open and search | about 125 to 150 ms wall time |

Timings vary by machine; compare before and after a change on the same one.

```sh
node --no-warnings --experimental-strip-types test/bench.core.ts
node --no-warnings --experimental-strip-types test/bench.relevance.ts --misses
```

[Concepts](concepts.md) · [Configuration](configuration.md) · [Architecture](architecture.md)
