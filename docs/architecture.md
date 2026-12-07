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

## Principles

- **The files are the truth.** Every record is a line of Markdown or a small JSON file a person can read, edit and diff. Nothing is only in the database.
- **One store, many doors.** The CLI, the MCP server, the hooks and the viewer all call the same store methods, so a rule such as "a low-confidence finding goes to review" holds everywhere.
- **Nothing is lost by accident.** Writes are atomic, edits keep every line they do not change, and removal goes to a trash.
- **Local first.** No network service is needed; the viewer listens on loopback only, and sync is Git.

## Data flow

### Writing a finding

1. A surface turns its input into a call: `vg add-finding`, the `add_finding` MCP tool or `POST /api/findings` all reach `store.addFinding()`.
2. The store checks the project name, the type, the confidence and the text limits, and decides whether the finding needs review.
3. It takes a lock on `FINDINGS.md`, so two processes cannot interleave their edits, reads the file, adds the line under today's date heading and writes it back through a temporary file and a rename.
4. The search index is not touched. It notices the change on the next search.

### Searching

1. `store.search()` compares each project's files, by inode, size and modification time, with the signatures it saved; projects that changed are indexed again. A new or unreadable index is rebuilt from the files.
2. The query is split into words, expanded with abbreviations, synonyms and typo matches, and run against the SQLite FTS5 table.
3. Candidates are scored on text relevance and on how much of the query they cover, then weighted by age according to their type. [Search internals](search.md) has the details.

### Prompt hooks

The agent runs `vg hook prompt` with a JSON event on standard input. The hook picks the project from the working folder's name, keeps the prompt's distinctive words, searches and replies with at most four snippets, or nothing. It never writes. [Hooks](hooks.md) has the rules.

### The viewer

`vg web` starts an HTTP server on loopback with a random token. The page calls the JSON API with the token in a header; the API validates every field and calls the same store methods. The server watches the store's folders and sends a `changed` event over a server-sent event stream, so an open page refreshes when a file changes, whoever changed it.

### Sync

`vg sync` runs maintenance, commits the store with Git, fetches, merges with the upstream, using a line-level merge for `FINDINGS.md` and `tasks.md`, and pushes. The index and the trash stay local.

## Dependencies

At run time Verdigris uses Node.js's built-in modules, including `node:sqlite` for the index, plus the MCP SDK and `zod` for the MCP server. The viewer, the terminal dashboard, the Markdown import and this documentation site use no libraries.

[Storage details](store.md) · [Security boundaries](security.md)
