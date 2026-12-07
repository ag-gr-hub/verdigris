# CLI reference

`vg` and `verdigris` invoke the same executable. Quote text containing spaces. In the synopsis below, uppercase names are arguments and square brackets indicate an optional argument. Use the returned record ID wherever an ID is required.

| Command and arguments | Result |
|---|---|
| `vg --help`, `vg -h` | Show usage. |
| `vg init [--apply] [--mcp-config FILE] [--settings FILE]` | Initialize the store and Git. Preview workspace changes or write them with backups. |
| `vg add-project PROJECT [SUMMARY]` | Create project files. An explicit summary is written to the project. |
| `vg add-finding PROJECT TEXT [--type TYPE]` | Record a finding and return its ID and metadata. |
| `vg findings PROJECT` | List the project’s findings with statuses. |
| `vg search QUERY [--project PROJECT]` | Return ranked findings, summaries and open tasks. |
| `vg supersede PROJECT ID BY_ID` | Record the replacement for the first finding. |
| `vg retract PROJECT ID REASON` | Withdraw a finding while preserving the reason. |
| `vg contradict PROJECT ID OTHER_ID REASON` | Record a conflict between two findings. |
| `vg tasks add PROJECT TEXT` | Create a task. |
| `vg tasks done PROJECT ID` | Mark a task complete. |
| `vg tasks list PROJECT` | List open and completed tasks. |
| `vg session start [PROJECT]` | Return the new session and any previous handoff. |
| `vg session end ID SUMMARY` | Close the session with its handoff. |
| `vg hook prompt`, `vg hook session-start`, `vg hook stop` | Run a host hook. Prompt and session-start consume JSON from stdin. |
| `vg mcp` | Serve MCP requests on stdio until the client disconnects. |
| `vg web [--port N] [--no-open]` | Print a local viewer URL and serve until interrupted. |
| `vg doctor` | Check store existence, readability and index access. |
| `vg reindex` | Rebuild the derived search index. |
| `vg sync` | Commit local store changes; pull and push when configured. |

`--json` produces machine-readable output on reads and commands that return records. A successful command that only changes state can have empty stdout. Streams such as MCP use their own protocol.

| Exit | Meaning |
|---:|---|
| 0 | Success |
| 1 | Operational failure, including a failed doctor check |
| 2 | Invalid command-line usage |
| 3 | Requested record not found |
| 4 | Invalid input |

[Finding types](concepts.md) · [Hook input](hooks.md) · [Store and sync](store.md)
