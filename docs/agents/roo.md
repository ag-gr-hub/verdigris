<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->
# Roo Code

`vg install roo` configures Roo Code. It previews every change and writes nothing until you add `--apply`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on 2026-12-07.

| | |
|---|---|
| Scopes | project |
| Automatic context | none: not offered by Roo Code |
| Instructions with `--rules` | none |

> [!NOTE]
> MCP only: no hooks are installed for this client.

## Project scope

```sh
vg install roo --scope project --apply
```

Run it in the project folder. The files below are written there, shown as they look in a project with no earlier configuration:

`~/work/billing/.roo/mcp.json`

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
