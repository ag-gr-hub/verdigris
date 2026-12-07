# MCP tool reference

Launch `verdigris mcp` as a stdio server. In a workspace MCP configuration, use `{"mcpServers":{"verdigris":{"command":"verdigris","args":["mcp"]}}}`. Pass the same store environment as the terminal. The client discovers tools with `tools/list` and calls them with `tools/call`. Successful results carry text content containing JSON. Project imports take the serialized export as a string. Task positions in this protocol count from zero. Check `isError` before reading results.

<!-- generated:mcp-count -->
The server offers 36 tools.
<!-- /generated:mcp-count -->

The sections from [list_projects](#list_projects) on are generated from the server's own `tools/list` answer and from real calls against a throwaway store, so the schemas and results match the code. IDs, dates and paths in the examples are stand-ins; use the IDs from your own store. The input schemas are also in [mcp-tools.json](reference/mcp-tools.json).

| Area | Tools |
|---|---|
| Projects | [list_projects](#list_projects), [add_project](#add_project), [get_project_summary](#get_project_summary), [set_project_summary](#set_project_summary), [rename_project](#rename_project), [archive_project](#archive_project), [unarchive_project](#unarchive_project), [delete_project](#delete_project), [export_project](#export_project), [import_project](#import_project) |
| Findings | [search_knowledge](#search_knowledge), [add_finding](#add_finding), [get_findings](#get_findings), [get_finding](#get_finding), [edit_finding](#edit_finding), [pin_finding](#pin_finding), [reinstate_finding](#reinstate_finding), [remove_finding](#remove_finding), [supersede_finding](#supersede_finding), [contradict_finding](#contradict_finding), [retract_finding](#retract_finding), [review_queue](#review_queue), [review_finding](#review_finding) |
| Tasks | [add_task](#add_task), [complete_task](#complete_task), [get_tasks](#get_tasks), [edit_task](#edit_task), [move_task](#move_task), [remove_task](#remove_task) |
| Sessions | [session_start](#session_start), [session_end](#session_end), [list_sessions](#list_sessions) |
| Store | [store_stats](#store_stats), [get_config](#get_config), [list_trash](#list_trash), [restore_trash](#restore_trash) |

## Errors and limits

A failed call returns `isError: true` with one sentence of text, such as `Project not found: billing.` or `Finding f03bbad61 not found in billing.` Messages never contain file paths. Text arguments are trimmed and limited to 8,000 characters. An import's `data` may be up to 4,000,000 characters.

`delete_project` moves the project to the trash rather than deleting it, and only when `confirm` repeats the name. `remove_finding`, `remove_task` and `delete_project` return the trash entry, whose `id` is what `restore_trash` takes.

Some store-wide actions are left to the person running the store and have no tool: changing settings, emptying the trash, pruning, maintenance, sync, reindex and doctor. Use the [CLI](cli.md) or the [viewer](web.md) for those. Agents can read settings with `get_config`.

<!-- generated:mcp-tools -->
## list_projects

List projects (archived: true lists archived ones).

| Argument | Type | Required |
|---|---|---|
| `archived` | boolean | no |

Example arguments:

```json
{}
```

Result:

```json
[
  "billing",
  "scratch"
]
```

## add_project

Create a project.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `summary` | string, up to 8,000 characters | no |

Example arguments:

```json
{"project":"billing","summary":"Invoice reconciliation"}
```

Result:

```json
{
  "project": "billing"
}
```

## get_project_summary

Read a project summary.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing"}
```

Result:

```json
"Invoice reconciliation and settlement files.\n"
```

## set_project_summary

Replace a project summary.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `summary` | string, up to 8,000 characters | yes |

Example arguments:

```json
{"project":"billing","summary":"Invoice reconciliation and settlement files."}
```

Result:

```json
{
  "project": "billing"
}
```

## rename_project

Rename a project.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `to` | any | yes |

Example arguments:

```json
{"project":"billing-copy","to":"billing-trial"}
```

Result:

```json
{
  "project": "billing-trial"
}
```

## archive_project

Archive a project: hidden from search and hooks, files kept.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing-trial"}
```

Result:

```json
{
  "project": "billing-trial"
}
```

## unarchive_project

Bring an archived project back.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing-trial"}
```

Result:

```json
{
  "project": "billing-trial"
}
```

## delete_project

Move a project to the trash. confirm must repeat the project name.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `confirm` | any | yes |

Example arguments:

```json
{"project":"billing-trial","confirm":"billing-trial"}
```

Result:

```json
{
  "id": "xfe372293",
  "kind": "project",
  "project": "billing-trial",
  "label": "billing-trial (4 findings)",
  "removed": "2026-03-04T09:30:00.000Z"
}
```

## export_project

Export a project as JSON.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing"}
```

Result:

```json
{
  "format": "verdigris-project",
  "version": 1,
  "project": "billing",
  "exported": "2026-03-04T09:30:00.000Z",
  "summary": "Invoice reconciliation and settlement files.\n",
  "findings": [
    {
      "id": "f865ab0d3",
      "project": "billing",
      "text": "Reconcile invoices after settlement",
      "status": "active",
      "created": "2026-03-04",
      "type": "decision"
    },
    {
      "id": "f3f524cdc",
      "project": "billing",
      "text": "Settlement files may arrive on Sundays and bank holidays",
      "status": "active",
      "created": "2026-03-04",
      "type": "context",
      "pinned": true,
      "confidence": 0.3
    },
    {
      "id": "fe4ab4e3b",
      "project": "billing",
      "text": "Reconcile invoices nightly at 02:00 UTC",
      "status": "contradicted",
…
```

## import_project

Import a project export (data is the JSON text).

| Argument | Type | Required |
|---|---|---|
| `data` | string, up to 4,000,000 characters | yes |
| `as` | string, 1–8000 characters | no |
| `merge` | boolean | no |

Example arguments:

```json
{"data":"<the export_project result, as a JSON string>","as":"billing-copy"}
```

Result:

```json
{
  "project": "billing-copy",
  "findings": 4,
  "tasks": 3,
  "skipped": 0
}
```

## search_knowledge

Search indexed memory.

| Argument | Type | Required |
|---|---|---|
| `query` | string, 1–8000 characters | yes |
| `project` | any | no |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | no |
| `limit` | integer, > 0 | no |
| `includeHistory` | boolean | no |
| `exact` | boolean | no |

Example arguments:

```json
{"query":"settlement","project":"billing","limit":3}
```

Result:

```json
[
  {
    "id": "f865ab0d3",
    "project": "billing",
    "kind": "finding",
    "snippet": "Reconcile invoices after settlement",
    "score": 1,
    "type": "decision",
    "created": "2026-03-04"
  },
  {
    "id": "billing/summary.md",
    "project": "billing",
    "kind": "doc",
    "snippet": "Invoice reconciliation and settlement files.",
    "score": 0.95
  },
  {
    "id": "f3f524cdc",
    "project": "billing",
    "kind": "finding",
    "snippet": "Settlement files may arrive on Sundays",
    "score": 0.91,
    "type": "context",
    "created": "2026-03-04"
  }
]
```

## add_finding

Record a finding. A confidence below the configured threshold sends it to review.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `text` | any | yes |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `source` | any | no |
| `confidence` | number, ≥ 0, ≤ 1 | no |

Example arguments:

```json
{"project":"billing","text":"Reconcile invoices after settlement","type":"decision"}
```

Result:

```json
{
  "id": "f865ab0d3",
  "project": "billing",
  "text": "Reconcile invoices after settlement",
  "status": "active",
  "created": "2026-03-04",
  "type": "decision"
}
```

## get_findings

List findings.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | no |

Example arguments:

```json
{"project":"billing","status":"active"}
```

Result:

```json
[
  {
    "id": "f865ab0d3",
    "project": "billing",
    "text": "Reconcile invoices after settlement",
    "status": "active",
    "created": "2026-03-04",
    "type": "decision"
  },
  {
    "id": "f3f524cdc",
    "project": "billing",
    "text": "Settlement files may arrive on Sundays",
    "status": "active",
    "created": "2026-03-04",
    "type": "context",
    "confidence": 0.3
  }
]
```

## get_finding

One finding with its supersede history and conflicts.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |

Example arguments:

```json
{"project":"billing","id":"fe4ab4e3b"}
```

Result:

```json
{
  "finding": {
    "id": "fe4ab4e3b",
    "project": "billing",
    "text": "Reconcile invoices nightly at 02:00 UTC",
    "status": "active",
    "created": "2026-03-04",
    "type": "decision"
  },
  "history": [
    {
      "id": "f865ab0d3",
      "project": "billing",
      "text": "Reconcile invoices after settlement",
      "status": "superseded",
      "created": "2026-03-04",
      "type": "decision",
      "supersededBy": "fe4ab4e3b"
    },
    {
      "id": "fe4ab4e3b",
      "project": "billing",
      "text": "Reconcile invoices nightly at 02:00 UTC",
      "status": "active",
      "created": "2026-03-04",
      "type": "decision"
    }
  ],
  "contradicts": []
}
```

## edit_finding

Change the text or type of a finding (type "none" removes it).

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `text` | any | no |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context`, `none` | no |

Example arguments:

```json
{"project":"billing","id":"f3f524cdc","text":"Settlement files may arrive on Sundays and bank holidays"}
```

Result:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays and bank holidays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "confidence": 0.3
}
```

## pin_finding

Pin a finding as a truth that never decays, or unpin it.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `pinned` | boolean | no |

Example arguments:

```json
{"project":"billing","id":"f3f524cdc"}
```

Result:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays and bank holidays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "confidence": 0.3,
  "pinned": true
}
```

## reinstate_finding

Make a superseded, retracted or contradicted finding active again.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |

Example arguments:

```json
{"project":"billing","id":"f865ab0d3"}
```

Result:

```json
{
  "id": "f865ab0d3",
  "project": "billing",
  "text": "Reconcile invoices after settlement",
  "status": "active",
  "created": "2026-03-04",
  "type": "decision"
}
```

## remove_finding

Move a finding to the trash.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |

Example arguments:

```json
{"project":"billing","id":"f608cdb52"}
```

Result:

```json
{
  "id": "x29f2394e",
  "kind": "finding",
  "project": "billing",
  "label": "Draft note to discard",
  "removed": "2026-03-04T09:30:00.000Z"
}
```

## supersede_finding

Replace a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `byId` | any | yes |

Example arguments:

```json
{"project":"billing","id":"f865ab0d3","byId":"fe4ab4e3b"}
```

Result:

```json
{
  "id": "f865ab0d3"
}
```

## contradict_finding

Record a conflicting finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `otherId` | any | yes |
| `reason` | any | yes |

Example arguments:

```json
{"project":"billing","id":"f625e0f64","otherId":"fe4ab4e3b","reason":"Two schedules cannot both hold"}
```

Result:

```json
{
  "id": "f625e0f64"
}
```

## retract_finding

Retract a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `reason` | any | yes |

Example arguments:

```json
{"project":"billing","id":"f625e0f64","reason":"The nightly run replaced it"}
```

Result:

```json
{
  "id": "f625e0f64"
}
```

## review_queue

Findings waiting for review: low confidence, flagged or contradicted.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | no |

Example arguments:

```json
{"project":"billing"}
```

Result:

```json
[
  {
    "finding": {
      "id": "f3f524cdc",
      "project": "billing",
      "text": "Settlement files may arrive on Sundays",
      "status": "active",
      "created": "2026-03-04",
      "type": "context",
      "review": true,
      "confidence": 0.3
    },
    "reasons": [
      "low-confidence"
    ],
    "conflicts": []
  }
]
```

## review_finding

Approve (keep; wins its conflicts) or reject (retract) a finding in review.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `decision` | `approve`, `reject` | yes |
| `reason` | any | no |

Example arguments:

```json
{"project":"billing","id":"f3f524cdc","decision":"approve"}
```

Result:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "confidence": 0.3
}
```

## add_task

Record a task.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `text` | any | yes |

Example arguments:

```json
{"project":"billing","text":"Check settlement dates"}
```

Result:

```json
{
  "id": "t8a37b83c",
  "project": "billing",
  "text": "Check settlement dates",
  "done": false,
  "created": "2026-03-04"
}
```

## complete_task

Mark a task done.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |

Example arguments:

```json
{"project":"billing","id":"t8a37b83c"}
```

Result:

```json
{
  "id": "t8a37b83c"
}
```

## get_tasks

List tasks.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing"}
```

Result:

```json
[
  {
    "id": "t8a37b83c",
    "project": "billing",
    "text": "Check settlement dates",
    "done": false,
    "created": "2026-03-04"
  },
  {
    "id": "t3e6558d0",
    "project": "billing",
    "text": "Write the reconciliation runbook",
    "done": false,
    "created": "2026-03-04"
  }
]
```

## edit_task

Change task text, or reopen it with done: false.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `text` | any | no |
| `done` | boolean | no |

Example arguments:

```json
{"project":"billing","id":"t8a37b83c","text":"Check settlement dates for bank holidays"}
```

Result:

```json
{
  "id": "t8a37b83c",
  "project": "billing",
  "text": "Check settlement dates for bank holidays",
  "done": false,
  "created": "2026-03-04"
}
```

## move_task

Move a task to a position, counting from 0.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |
| `position` | integer, ≥ 0 | yes |

Example arguments:

```json
{"project":"billing","id":"t8a37b83c","position":1}
```

Result:

```json
[
  {
    "id": "t3e6558d0",
    "project": "billing",
    "text": "Write the reconciliation runbook",
    "done": false,
    "created": "2026-03-04"
  },
  {
    "id": "t8a37b83c",
    "project": "billing",
    "text": "Check settlement dates",
    "done": false,
    "created": "2026-03-04"
  }
]
```

## remove_task

Move a task to the trash.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | any | yes |

Example arguments:

```json
{"project":"billing","id":"td5fa38a1"}
```

Result:

```json
{
  "id": "x05bb5f04",
  "kind": "task",
  "project": "billing",
  "label": "Temporary task",
  "removed": "2026-03-04T09:30:00.000Z"
}
```

## session_start

Start a session.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | no |

Example arguments:

```json
{"project":"billing"}
```

Result:

```json
{
  "session": {
    "id": "sd34beeb7",
    "started": "2026-03-04T09:30:00.000Z",
    "project": "billing"
  }
}
```

## session_end

Close a session.

| Argument | Type | Required |
|---|---|---|
| `id` | string, 1–8000 characters | yes |
| `summary` | any | yes |

Example arguments:

```json
{"id":"sd34beeb7","summary":"Reconciliation schedule settled; runbook next."}
```

Result:

```json
{
  "id": "sd34beeb7"
}
```

## list_sessions

List sessions, newest first.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | no |
| `limit` | integer, > 0 | no |

Example arguments:

```json
{"project":"billing","limit":5}
```

Result:

```json
[
  {
    "id": "sd34beeb7",
    "started": "2026-03-04T09:30:00.000Z",
    "project": "billing",
    "ended": "2026-03-04T09:30:00.000Z",
    "summary": "Reconciliation schedule settled; runbook next."
  }
]
```

## store_stats

Counts by status, type and age.

No arguments.

Example arguments:

```json
{}
```

Result:

```json
{
  "projects": 2,
  "archived": 0,
  "findings": {
    "total": 4,
    "byStatus": {
      "active": 2,
      "superseded": 0,
      "retracted": 1,
      "contradicted": 1
    },
    "byType": {
      "decision": 3,
      "pitfall": 0,
      "pattern": 0,
      "bug": 0,
      "workaround": 0,
      "context": 1,
      "untyped": 0
    },
    "pinned": 1,
    "review": 0,
    "byAge": {
      "fresh": 4,
      "recent": 0,
      "weathering": 0,
      "settled": 0
    },
    "oldest": "2026-03-04",
    "newest": "2026-03-04"
…
```

## get_config

Read the store settings.

No arguments.

Example arguments:

```json
{}
```

Result:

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

## list_trash

List removed items.

No arguments.

Example arguments:

```json
{}
```

Result:

```json
[
  {
    "id": "x05bb5f04",
    "kind": "task",
    "project": "billing",
    "label": "Temporary task",
    "removed": "2026-03-04T09:30:00.000Z"
  },
  {
    "id": "x29f2394e",
    "kind": "finding",
    "project": "billing",
    "label": "Draft note to discard",
    "removed": "2026-03-04T09:30:00.000Z"
  }
]
```

## restore_trash

Put a removed item back.

| Argument | Type | Required |
|---|---|---|
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"id":"x05bb5f04"}
```

Result:

```json
{
  "id": "x05bb5f04",
  "kind": "task",
  "project": "billing",
  "label": "Temporary task",
  "removed": "2026-03-04T09:30:00.000Z"
}
```

## Error results

A failed call sets `isError`. For example, `get_finding` with an unknown ID returns:

```json
{
  "content": [
    {
      "type": "text",
      "text": "Finding f92aaf17d not found in billing."
    }
  ],
  "isError": true
}
```

<!-- /generated:mcp-tools -->
