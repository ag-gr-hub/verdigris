<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# Continue

`vg install continue` configures Continue. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | project |
| Automatic context | none: not offered by Continue |
| Instructions with `--rules` | project |

> [!NOTE]
> MCP only: no hooks are installed for this client.

> [!NOTE]
> Continue uses MCP tools in agent mode only.

## Project scope

```sh
vg install continue --scope project --rules --apply
```

Run it in the project folder. The files below are written there, shown as they look in a project with no earlier configuration:

`~/work/billing/.continue/mcpServers/verdigris.yaml`

```yaml
name: Verdigris
version: 0.0.1
schema: v1
mcpServers:
  - name: verdigris
    command: verdigris
    args:
      - mcp
```

`~/work/billing/.continue/rules/verdigris.md` (with `--rules`)

```markdown
---
name: Verdigris memory
alwaysApply: true
---

## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the `verdigris` MCP server. The project name is this folder's name.

- Before starting on a topic, call `search_knowledge` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with `add_finding`.
- Check open work with `get_tasks` and mark it done with `complete_task`.
- At the end of a session, call `session_end` with a short summary and pass `suggestions`: findings from this session worth keeping. They wait for the user's approval.
```
