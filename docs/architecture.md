# Architecture

![CLI, MCP and hooks call the store. The browser goes through a loopback HTTP API. Store methods use Markdown, JSON and a rebuildable SQLite index.](architecture.svg)

| Boundary | Responsibility |
|---|---|
| `src/core/types.ts` | Shared record types and store contract. |
| `src/core/store.ts` | The store: projects, findings and their lifecycle, tasks, sessions, trash, retention, export and import, stats and the graph. It re-exports the helpers below so existing imports keep working. |
| `src/core/search-index.ts` | The disposable SQLite FTS5 index: opening it on disk or in memory, refreshing changed projects, and search with scoring and expansion. |
| `src/core/format.ts` | The `FINDINGS.md` and `tasks.md` line formats and their metadata comments. |
| `src/core/files.ts` | Atomic writes, cross-process locks and line-preserving edits. |
| `src/core/validate.ts`, `layout.ts`, `config.ts`, `scoring.ts`, `graph.ts`, `records.ts` | IDs, names and text limits; file names in the store; `config.json`; age decay and query terms; graph terms; result shapes. |
| `src/core/expand.ts` | Query expansion: abbreviations from the store, synonyms, typo matching against index terms. |
| `src/core/markdown.ts` | Parsing Markdown notes for `vg import-md`. |
| `src/core/git.ts` | Git subprocesses for initialization, committing, pulling and pushing. |
| `src/cli/`, `src/mcp/`, `src/hooks/` | Translate arguments, tool requests and host events into store operations. |
| `src/web/server.ts`, `api.ts` | Bind loopback, validate HTTP requests, stream change events and dispatch JSON routes. |
| `src/web/ui/` | Browser state, forms, graph rendering and authenticated requests. |

A finding write updates a dated Markdown bullet. Subsequent search checks project file signatures, refreshes affected index rows and runs an FTS query. The index can be discarded and rebuilt from source records. A session end updates its JSON handoff. Browser changes go through the same mutation logic as the terminal. File notifications let an open viewer refetch records edited elsewhere.

[Storage details](store.md) · [Security boundaries](security.md)
