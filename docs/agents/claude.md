<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# Claude Code

`vg install claude` configures Claude Code. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | project, user |
| Automatic context | prompt and session start |
| Instructions with `--rules` | project, user |

> [!NOTE]
> Close the client before installing at user scope, since it rewrites ~/.claude.json itself.

## Project scope

```sh
vg install claude --scope project --rules --apply
```

Run it in the project folder. The files below are written there, shown as they look in a project with no earlier configuration:

`~/work/billing/.mcp.json`

```json
{
  "mcpServers": {
    "verdigris": {
      "command": "verdigris",
      "args": [
        "mcp"
      ]
    }
  }
}
```

`~/work/billing/.claude/settings.json`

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

`~/work/billing/CLAUDE.md` (with `--rules`)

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
vg install claude --scope user --rules --apply
```

The files below are written in your home folder, shown as they look when they did not exist before:

`~/.claude.json`

```json
{
  "mcpServers": {
    "verdigris": {
      "command": "verdigris",
      "args": [
        "mcp"
      ]
    }
  }
}
```

`~/.claude/settings.json`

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

`~/.claude/CLAUDE.md` (with `--rules`)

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
