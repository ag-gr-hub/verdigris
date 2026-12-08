<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# Cline CLI

`vg install cline` configures Cline CLI. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | user |
| Automatic context | none: Cline hooks are SDK plugins, not commands |
| Instructions with `--rules` | user |

> [!NOTE]
> MCP only: no hooks are installed for this client.

> [!NOTE]
> This is the Cline CLI file. In the editor extension, add the same entry from the MCP Servers panel.

## User scope

```sh
vg install cline --scope user --rules --apply
```

The files below are written in your home folder, shown as they look when they did not exist before:

`~/.cline/data/settings/cline_mcp_settings.json`

```json
{
  "mcpServers": {
    "verdigris": {
      "command": "verdigris",
      "args": [
        "mcp"
      ],
      "disabled": false
    }
  }
}
```

`~/Documents/Cline/Rules/verdigris.md` (with `--rules`)

```markdown
## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the `verdigris` MCP server. The project name is this folder's name.

- Before starting on a topic, call `search_knowledge` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with `add_finding`.
- Check open work with `get_tasks` and mark it done with `complete_task`.
- At the end of a session, call `session_end` with a short summary and pass `suggestions`: findings from this session worth keeping. They wait for the user's approval.
```
