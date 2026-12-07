# Configuration

| Setting | Scope | Effect |
|---|---|---|
| `VERDIGRIS_HOME` | Process environment | Store root. Defaults to `~/.verdigris`. Set it consistently for the terminal, MCP client and hook host. |
| `--settings FILE` | Initialization | Host settings to preview or merge for prompt and session-start hooks. |
| `--mcp-config FILE` | Initialization | Destination of the MCP server definition. Defaults to the workspace’s `.mcp.json`. |
| `--apply` | Initialization | Writes the previewed workspace changes and backs up replaced files. |
| `--port N`, `--no-open` | Viewer startup | Choose a loopback port or suppress automatic browser launch. Port zero requests a free port. |

Build and test with Node.js 22.13 or newer. The package declares Node.js 22.5 as the minimum. Earlier 22.x versions that gate SQLite need the experimental SQLite runtime option.

## Store preferences

The store reads `config.json` from its root and fills omitted keys from defaults. The file uses nested JSON objects for the hook and keyword settings.

```json
{
  "retentionDays": 30,
  "reviewBelow": 0.5,
  "hook": { "scoreFloor": 0.05, "maxResults": 4 },
  "keywords": { "stop": [], "minLength": 3 }
}
```

| Key | Accepted values | Meaning |
|---|---|---|
| `retentionDays` | Integer 1–3650 | Age beyond which pruning removes trash and ended session records. |
| `reviewBelow` | 0–1 | Flag new findings recorded with confidence below this value. |
| `hook.scoreFloor` | 0–1 | Minimum normalized score for a prompt snippet. |
| `hook.maxResults` | Integer 1–10 | Maximum number of snippets to inject. The context character budget also applies. |
| `keywords.stop` | Up to 500 words, 64 characters each | Additional stop words, normalized to lowercase. |
| `keywords.minLength` | Integer 2–12 | Minimum length of prompt keywords. |

A malformed configuration reports an error. Restore valid JSON or remove a setting to resume its default.

## Change one preference

```sh
vg config get retentionDays
vg config set hook.scoreFloor 0.08
vg config unset hook.scoreFloor
```

The last line removes the override so the default applies again. For search noise from a team-specific word, add it to `keywords.stop` before raising the floor for every query.

[Hook registration](hooks.md) · [Store backups](store.md)
