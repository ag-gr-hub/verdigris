# Configuration

| Setting | Scope | Effect |
|---|---|---|
| `VERDIGRIS_HOME` | Process environment | Store root. Defaults to `~/.verdigris`. Set it consistently for the terminal, MCP client and hook host. |
| `--settings FILE` | Initialization | Host settings to preview or merge for prompt and session-start hooks. |
| `--mcp-config FILE` | Initialization | Destination of the MCP server definition. Defaults to the workspace’s `.mcp.json`. |
| `--apply` | Initialization | Writes the previewed workspace changes and backs up replaced files. |
| `--port N`, `--no-open` | Viewer startup | Choose a loopback port or suppress automatic browser launch. Port zero requests a free port. |

Build and test with Node.js 22.13 or newer. The package declares Node.js 22.5 as the minimum; earlier 22.x versions that gate SQLite need the experimental SQLite runtime option.

[Hook registration](hooks.md) · [Store backups](store.md)
