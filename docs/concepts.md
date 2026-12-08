# Concepts

A **project** groups findings, a free-form summary and tasks under a short filesystem-safe name. Matching the name to the workspace directory lets a hook select the right project. A **finding** is one statement you want to retrieve later. “Reconcile invoices after settlement” is easier to search and supersede than an entire debugging transcript.

## Types and age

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

A finding's weight halves with each half-life of age and never drops below 0.05. The table is generated from `src/core/scoring.ts`. [Search internals](search.md) explains how the weight combines with relevance.

The index matches word stems and prefixes, ranks candidates with SQLite FTS5, normalizes relevance within the result set, and applies the finding’s age weight. A half-life describes a ranking adjustment. The Markdown record remains in the store. A contradicted finding also receives a score penalty.

Search also looks past the exact words you type, without a network or a model. Each query word is widened with:

- abbreviations the store spells out somewhere, so `dlq` finds “Dead letter queue (DLQ)” and `k8s` finds “Kubernetes (k8s)”,
- common engineering synonyms such as `db` and database, `auth` and login, `throttling` and rate limit, kept only when the store uses them,
- for a word the store never uses, the closest words it does use, so `terrafrom` finds Terraform.

These variants count for less than the word itself. Results are then ranked half by text relevance and half by how much of the query they cover, with rarer words counting for more. `vg search --exact`, and `exact` in the MCP tool, match only the words typed. The prompt hook always matches exactly.

## Finding lifecycle

New findings are active. Supersede one when a newer finding replaces it. Retract one when the statement itself is wrong and you want to preserve the reason. Contradict two when both deserve to be kept under review. Normal search hides superseded and retracted findings. History and status filters let you inspect them. IDs survive edits to tracked findings.

## Tasks and handoffs

A task is a checkbox with an ID. Open tasks can appear in search. Completing a task preserves its record. A session records a start time, an optional project, and an end summary. Starting a session can return the previous completed handoff. The session-start hook reads the handoff without creating another session.

## Truths and review

Pin a finding as a **truth** when its importance should survive normal ageing. Pinning bypasses the age penalty. The finding still needs to match the search. Unpinning restores its type’s ordinary decay.

Confidence is a number from 0 to 1 supplied when recording a finding. A finding recorded below the review threshold is flagged. The review queue includes flagged findings and active conflicts. Check the linked records before approving a side: approval clears the flag and supersedes unresolved opponents. Rejection retracts the finding and records a reason. Reinstating a finding restores active status and releases its contradiction links.

Agents can also **suggest** findings instead of recording them: at the end of a session, through `session_end`, or at any time through `suggest_findings`. A suggestion waits in the review queue and is left out of search and the hooks until someone approves it, so nothing an agent proposes becomes part of the memory without a person agreeing. Approval makes it an ordinary active finding; rejection retracts it. A suggestion that repeats an existing finding is skipped.

History follows replacement links in both directions. Use it to answer “what changed?” before editing a statement in place. A correction to wording can keep the same ID. A changed decision is usually better represented as a new finding that supersedes the old one.

## Projects over time

A project can be renamed; its files, finding IDs and session records follow the new name. Archive a project you no longer work on: it leaves search, hooks and the viewer's lists, and its files stay under `.archive/` until you unarchive it. Export writes one project as JSON, which another store can import under a new name or merge into an existing project.

## Trash, undo and retention

Removing a finding or task, or deleting a project, moves it to the store's trash with its ID and metadata, so it can be restored exactly. Deleting a project asks you to repeat its name. The viewer offers Undo for a few seconds after most changes. Pruning permanently drops trash entries and ended sessions older than the retention window, 30 days by default. Emptying the trash drops everything in it at once. Optional retention settings also archive projects that have gone quiet and move findings that were superseded or retracted long ago to the trash; `vg maintain` and `vg sync` apply them. Superseding and retracting record the date of the change, which is what expiry counts from.

## Settings

Store-wide settings live in `config.json` at the root of the store: the retention window, the confidence below which new findings go to review, and how the prompt hook chooses what to inject. Change them with `vg config`, in the viewer's Store view, or by editing the file.

[Command reference](cli.md) · [On-disk records](store.md) · [Configuration](configuration.md)
