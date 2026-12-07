# Configuration

| Setting | Scope | Effect |
|---|---|---|
| `VERDIGRIS_HOME` | Process environment | Store root. Defaults to `~/.verdigris`. Set it consistently for the terminal, MCP client and hook host. |
| `--settings FILE` | Initialization | Host settings to preview or merge for prompt and session-start hooks. |
| `--mcp-config FILE` | Initialization | Destination of the MCP server definition. Defaults to the workspace’s `.mcp.json`. |
| `--apply` | Initialization | Writes the previewed workspace changes and backs up replaced files. |
| `--port N`, `--no-open` | Viewer startup | Choose a loopback port or suppress automatic browser launch. Port zero requests a free port. |

Verdigris needs Node.js 22.13 or newer, the first 22.x release with SQLite available without a flag. CI runs on Node.js 22 and 24.

## Store preferences

The store reads `config.json` from its root and fills omitted keys from defaults. The file uses nested JSON objects for the hook and keyword settings.

<!-- generated:config-defaults -->
```json
{
  "retentionDays": 30,
  "retention": {
    "archiveAfterDays": 0,
    "expireAfterDays": 0
  },
  "reviewBelow": 0.5,
  "hook": {
    "scoreFloor": 0.05,
    "maxResults": 4
  },
  "keywords": {
    "stop": [],
    "minLength": 3
  }
}
```
<!-- /generated:config-defaults -->

The keys, defaults and ranges below are generated from the store's own validation rules. `vg config`, the viewer's Store view and `PATCH /api/config` all check values against them, and a value outside the range is refused with exit code 4.

<!-- generated:config-keys -->
| Key | Default | Accepted values | Meaning |
|---|---|---|---|
| `retentionDays` | `30` | Whole number from 1 to 3650 | Days removed items stay in the trash and ended sessions are kept. |
| `retention.archiveAfterDays` | `0` | Whole number from 0 to 3650 | Archive projects with no new findings, tasks or sessions for this many days during maintenance. 0 turns it off. |
| `retention.expireAfterDays` | `0` | Whole number from 0 to 3650 | Move findings superseded or retracted this many days ago to the trash during maintenance. 0 turns it off. |
| `reviewBelow` | `0.5` | Number from 0 to 1 | Findings recorded with a lower confidence wait in the review queue. |
| `hook.scoreFloor` | `0.05` | Number from 0 to 1 | Lowest search score the prompt hook will inject. |
| `hook.maxResults` | `4` | Whole number from 1 to 10 | Most findings the prompt hook injects at once. |
| `keywords.stop` | `[]` | List of words, up to 500, 64 characters each | Extra words the prompt hook never searches for. |
| `keywords.minLength` | `3` | Whole number from 2 to 12 | Shortest prompt word the hook searches for. |
<!-- /generated:config-keys -->

Notes on the less obvious keys:

- `retentionDays` also decides how long removed items can be restored: pruning drops trash entries and ended session records older than this.
- `retention.archiveAfterDays` looks at a project's newest finding, task or session. `retention.expireAfterDays` counts from the day a finding was superseded or retracted, and pinned findings are kept.
- `reviewBelow` applies when a finding is recorded with a confidence. Findings recorded without one never wait for review.
- `hook.scoreFloor` is a normalised score from 0 to 1; the context character budget also limits what `hook.maxResults` allows.
- Words in `keywords.stop` are stored in lower case.

A malformed configuration reports an error. Restore valid JSON or remove a setting to resume its default.

## Automatic retention

`vg maintain` applies the retention settings in one pass: it archives quiet projects, moves long-withdrawn findings to the trash, then deletes trash and ended sessions older than `retentionDays`. It previews by default; add `--apply` to make the changes. `vg sync` runs the same maintenance before it commits, so a synced store tidies itself, and `vg sync --dry-run` shows what it would do. In the viewer, **Tidy up** in the Store view previews first and applies on a second press.

Archiving and expiry are reversible: archived projects come back with `vg project unarchive`, and expired findings wait in the trash for `retentionDays` before pruning deletes them.

```sh
vg config set retention.expireAfterDays 180
vg config set retention.archiveAfterDays 365
vg maintain
vg maintain --apply
```

## Change one preference

```sh
vg config get retentionDays
vg config set hook.scoreFloor 0.08
vg config unset hook.scoreFloor
```

The last line removes the override so the default applies again. For search noise from a team-specific word, add it to `keywords.stop` before raising the floor for every query.

[Hook registration](hooks.md) · [Store backups](store.md)
