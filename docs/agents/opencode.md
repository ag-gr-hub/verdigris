<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# opencode

`vg install opencode` configures opencode. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | project, user |
| Automatic context | none: opencode extends through plugins, not commands |
| Instructions with `--rules` | project, user |

> [!NOTE]
> MCP only: no hooks are installed for this client.

## Project scope

```sh
vg install opencode --scope project --rules --apply
```

Run it in the project folder. The files below are written there, shown as they look in a project with no earlier configuration:

`~/work/billing/opencode.json`

```json
{
  "mcp": {
    "servers": {
      "verdigris": {
        "type": "local",
        "command": [
          "verdigris",
          "mcp"
        ]
      }
    }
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
vg install opencode --scope user --rules --apply
```

The files below are written in your home folder, shown as they look when they did not exist before:

`~/.config/opencode/opencode.json`

```json
{
  "mcp": {
    "servers": {
      "verdigris": {
        "type": "local",
        "command": [
          "verdigris",
          "mcp"
        ]
      }
    }
  }
}
```

`~/.config/opencode/AGENTS.md` (with `--rules`)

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
