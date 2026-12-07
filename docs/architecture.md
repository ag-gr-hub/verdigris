# Architecture

![CLI, MCP and hooks call the store. The browser goes through a loopback HTTP API. Store methods use Markdown, JSON and a rebuildable SQLite index.](architecture.svg)

| Boundary | Responsibility |
|---|---|
| `src/core/types.ts` | Shared record types and store contract. |
| `src/core/store.ts` | Project and path validation, Markdown parsing, lifecycle changes, lock-protected writes, session storage, indexing, search scoring and graph construction. |
| `src/core/expand.ts` | Query expansion: abbreviations from the store, synonyms, typo matching against index terms. |
| `src/core/markdown.ts` | Parsing Markdown notes for `vg import-md`. |
| `src/core/git.ts` | Git subprocesses for initialization, committing, pulling and pushing. |
| `src/cli/`, `src/mcp/`, `src/hooks/` | Translate arguments, tool requests and host events into store operations. |
| `src/web/server.ts`, `api.ts` | Bind loopback, validate HTTP requests, stream change events and dispatch JSON routes. |
| `src/web/ui/` | Browser state, forms, graph rendering and authenticated requests. |

A finding write updates a dated Markdown bullet. Subsequent search checks project file signatures, refreshes affected index rows and runs an FTS query. The index can be discarded and rebuilt from source records. A session end updates its JSON handoff. Browser changes go through the same mutation logic as the terminal. File notifications let an open viewer refetch records edited elsewhere.

[Storage details](store.md) · [Security boundaries](security.md)
