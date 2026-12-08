<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# Codex CLI

`vg install codex` configures Codex CLI. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | project, user |
| Automatic context | prompt and session start, after you trust them with /hooks |
| Instructions with `--rules` | project, user |

> [!NOTE]
> Codex reads project configuration only in projects you have trusted.

> [!NOTE]
> Codex runs a new hook only after you review and trust it: run /hooks in Codex.

## Project scope

```sh
vg install codex --scope project --rules --apply
```

Run it in the project folder. The files below are written there, shown as they look in a project with no earlier configuration:

`~/work/billing/.codex/config.toml`

```toml
[mcp_servers.verdigris]
command = "verdigris"
args = ["mcp"]
env_vars = ["VERDIGRIS_HOME"]
```

`~/work/billing/.codex/hooks.json`

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "verdigris hook prompt"
          }
        ]
      }
    ],
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "verdigris hook session-start"
          }
        ]
      }
    ]
  }
}
```

`~/work/billing/AGENTS.md` (with `--rules`)

```markdown
<!-- verdigris:start -->
## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the `verdigris` MCP server. The project name is this folder's name.

- Before starting on a topic, call `search_knowledge` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with `add_finding`.
- Check open work with `get_tasks` and mark it done with `complete_task`.
- At the end of a session, call `session_end` with a short summary and pass `suggestions`: findings from this session worth keeping. They wait for the user's approval.
<!-- verdigris:end -->
```

## User scope

```sh
vg install codex --scope user --rules --apply
```

The files below are written in your home folder, shown as they look when they did not exist before:

`~/.codex/config.toml`

```toml
[mcp_servers.verdigris]
command = "verdigris"
args = ["mcp"]
env_vars = ["VERDIGRIS_HOME"]
```

`~/.codex/hooks.json`

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "verdigris hook prompt"
          }
        ]
      }
    ],
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "verdigris hook session-start"
          }
        ]
      }
    ]
  }
}
```

`~/.codex/AGENTS.md` (with `--rules`)

```markdown
<!-- verdigris:start -->
## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the `verdigris` MCP server. The project name is this folder's name.

- Before starting on a topic, call `search_knowledge` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with `add_finding`.
- Check open work with `get_tasks` and mark it done with `complete_task`.
- At the end of a session, call `session_end` with a short summary and pass `suggestions`: findings from this session worth keeping. They wait for the user's approval.
<!-- verdigris:end -->
```
