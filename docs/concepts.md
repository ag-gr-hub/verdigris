# Concepts

A **project** groups findings, a free-form summary and tasks under a short filesystem-safe name. Matching the name to the workspace directory lets a hook select the right project. A **finding** is one statement you want to retrieve later. “Reconcile invoices after settlement” is easier to search and supersede than an entire debugging transcript.

## Types and age

| Type | Suitable for | Search half-life |
|---|---|---:|
| decision | A choice and the reason for it | No age penalty |
| pattern | A repeatable technique | 365 days |
| pitfall | A recurring trap | 365 days |
| workaround | A temporary escape hatch | 60 days |
| bug | A known defect | 30 days |
| context | Background likely to change | 30 days |
| Untyped | A general note | 120 days |

The index matches words and prefixes, ranks candidates with SQLite FTS5, normalizes relevance within the result set, and applies the finding’s age weight. A half-life describes a ranking adjustment. The Markdown record remains in the store. A contradicted finding also receives a score penalty.

## Finding lifecycle

New findings are active. Supersede one when a newer finding replaces it. Retract one when the statement itself is wrong and you want to preserve the reason. Contradict two when both deserve to be kept under review. Normal search hides superseded and retracted findings; history and status filters let you inspect them. IDs survive edits to tracked findings.

## Tasks and handoffs

A task is a checkbox with an ID. Open tasks can appear in search; completing a task preserves its record. A session records a start time, an optional project, and an end summary. Starting a session can return the previous completed handoff. The session-start hook reads the handoff without creating another session.

[Command reference](cli.md) · [On-disk records](store.md)
