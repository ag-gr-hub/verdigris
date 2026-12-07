# MCP tool reference

Launch `verdigris mcp` as a stdio server. In a workspace MCP configuration, use `{"mcpServers":{"verdigris":{"command":"verdigris","args":["mcp"]}}}`. Pass the same store environment as the terminal. The client discovers tools with `tools/list` and calls them with `tools/call`. Successful results carry text content containing JSON. Check `isError` before reading results. Substitute IDs from your own store in the examples.

## search_knowledge

Search indexed memory.

| Argument | Type | Required |
|---|---|---|
| `query` | string ≤ 8000 characters | yes |
| `project` | undefined | no |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | no |
| `limit` | integer > 0 | no |
| `includeHistory` | boolean | no |

Example arguments:

```json
{"query":"settlement","project":"billing","limit":3}
```

## add_finding

Record a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `text` | undefined | yes |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `source` | undefined | no |

Example arguments:

```json
{"project":"billing","text":"Review incoming settlement files"}
```

## get_findings

List findings.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | no |

Example arguments:

```json
{"project":"billing","status":"active"}
```

## get_project_summary

Read a project summary.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |

Example arguments:

```json
{"project":"billing"}
```

## add_task

Record a task.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `text` | undefined | yes |

Example arguments:

```json
{"project":"billing","text":"Check invoice totals"}
```

## complete_task

Mark a task done.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `id` | undefined | yes |

Example arguments:

```json
{"project":"billing","id":"t3148841f"}
```

## get_tasks

List tasks.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |

Example arguments:

```json
{"project":"billing"}
```

## session_start

Start a session.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | no |

Example arguments:

```json
{"project":"billing"}
```

## session_end

Close a session.

| Argument | Type | Required |
|---|---|---|
| `id` | string ≤ 8000 characters | yes |
| `summary` | undefined | yes |

Example arguments:

```json
{"id":"sdee17669","summary":"Totals checked"}
```

## supersede_finding

Replace a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `id` | undefined | yes |
| `byId` | undefined | yes |

Example arguments:

```json
{"project":"billing","id":"f75a5752b","byId":"f35940632"}
```

## contradict_finding

Record a conflicting finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `id` | undefined | yes |
| `otherId` | undefined | yes |
| `reason` | undefined | yes |

Example arguments:

```json
{"project":"billing","id":"f75a5752b","otherId":"fc87e3fbf","reason":"Different scope"}
```

## retract_finding

Retract a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string ≤ 8000 characters | yes |
| `id` | undefined | yes |
| `reason` | undefined | yes |

Example arguments:

```json
{"project":"billing","id":"fc87e3fbf","reason":"Covered by decision"}
```
