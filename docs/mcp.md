# MCP tool reference

Launch `verdigris mcp` as a stdio server. In a workspace MCP configuration, use `{"mcpServers":{"verdigris":{"command":"verdigris","args":["mcp"]}}}`. Pass the same store environment as the terminal. The client discovers tools with `tools/list` and calls them with `tools/call`. Successful results carry text content containing JSON. Project imports take the serialized export as a string. Task positions in this protocol count from zero. Check `isError` before reading results. Substitute IDs from your own store in the examples.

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

## list_projects

List projects (archived: true lists archived ones).

| Argument | Type | Required |
|---|---|---|
| `archived` | boolean | no |

Example arguments:

```json
{"archived":true}
```

## add_project

Create a project.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `summary` | string ≤ 8000 characters | no |

Example arguments:

```json
{"project":"reports","summary":"Monthly summaries"}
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

## set_project_summary

Replace a project summary.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `summary` | string ≤ 8000 characters | yes |

Example arguments:

```json
{"project":"reports","summary":"Monthly settlement reports"}
```

## rename_project

Rename a project.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `to` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"reports","to":"monthly"}
```

## archive_project

Archive a project: hidden from search and hooks, files kept.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"monthly"}
```

## unarchive_project

Bring an archived project back.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"monthly"}
```

## delete_project

Move a project to the trash. confirm must repeat the project name.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `confirm` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"report-copy","confirm":"report-copy"}
```

## export_project

Export a project as JSON.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"monthly"}
```

## import_project

Import a project export (data is the JSON text).

| Argument | Type | Required |
|---|---|---|
| `data` | string ≤ 4000000 characters | yes |
| `as` | string, 1–8000 characters | no |
| `merge` | boolean | no |

Example arguments:

```json
{"data":"{\"format\":\"verdigris-project\",\"version\":1,\"project\":\"monthly\",\"exported\":\"2026-12-07T01:02:46.847Z\",\"summary\":\"Monthly settlement reports\\n\",\"findings\":[],\"tasks\":[]}","as":"report-copy"}
```

## search_knowledge

Search indexed memory.

| Argument | Type | Required |
|---|---|---|
| `query` | string, 1–8000 characters | yes |
| `project` | string, 1–8000 characters | no |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | no |
| `limit` | integer > 0 | no |
| `includeHistory` | boolean | no |
| `exact` | boolean: match only the words given, without abbreviations, synonyms or typo matching | no |

Example arguments:

```json
{"query":"settlement","project":"billing","limit":3}
```

## add_finding

Record a finding. A confidence below the configured threshold sends it to review.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `text` | string, 1–8000 characters | yes |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context` | no |
| `source` | string, 1–8000 characters | no |
| `confidence` | number ≥ 0 ≤ 1 | no |

Example arguments:

```json
{"project":"billing","text":"Check settlement timezone","confidence":0.25,"type":"context","source":"notes"}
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

## get_finding

One finding with its supersede history and conflicts.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f03bbad61"}
```

## edit_finding

Change the text or type of a finding (type "none" removes it).

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `text` | string, 1–8000 characters | no |
| `type` | `decision`, `pitfall`, `pattern`, `bug`, `workaround`, `context`, `none` | no |

Example arguments:

```json
{"project":"billing","id":"f03bbad61","text":"Use posted settlement batches","type":"decision"}
```

## pin_finding

Pin a finding as a truth that never decays, or unpin it.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `pinned` | boolean | no |

Example arguments:

```json
{"project":"billing","id":"f03bbad61","pinned":true}
```

## reinstate_finding

Make a superseded, retracted or contradicted finding active again.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f6c51e140"}
```

## remove_finding

Move a finding to the trash.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f5ed0de26"}
```

## supersede_finding

Replace a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `byId` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f06dc0af2","byId":"f03bbad61"}
```

## contradict_finding

Record a conflicting finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `otherId` | string, 1–8000 characters | yes |
| `reason` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f06dc0af2","otherId":"f6c51e140","reason":"Different scope"}
```

## retract_finding

Retract a finding.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `reason` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"f6c51e140","reason":"Covered by decision"}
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

## review_finding

Approve a finding to keep it and supersede its unresolved opponents. Reject it to record a retraction.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `decision` | `approve`, `reject` | yes |
| `reason` | string, 1–8000 characters | no |

Example arguments:

```json
{"project":"billing","id":"f5ed0de26","decision":"approve"}
```

## add_task

Record a task.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `text` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","text":"Check invoice totals"}
```

## complete_task

Mark a task done.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"t90baa89a"}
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

## edit_task

Change task text, or reopen it with done: false.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `text` | string, 1–8000 characters | no |
| `done` | boolean | no |

Example arguments:

```json
{"project":"billing","id":"t90baa89a","text":"Inspect ledger totals","done":false}
```

## move_task

Move a task to a position, counting from 0.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |
| `position` | integer ≥ 0 | yes |

Example arguments:

```json
{"project":"billing","id":"t90baa89a","position":0}
```

## remove_task

Move a task to the trash.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | yes |
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"project":"billing","id":"t90baa89a"}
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

## session_end

Close a session.

| Argument | Type | Required |
|---|---|---|
| `id` | string, 1–8000 characters | yes |
| `summary` | string, 1–8000 characters | yes |

Example arguments:

```json
{"id":"s4f439d84","summary":"Totals checked"}
```

## list_sessions

List sessions, newest first.

| Argument | Type | Required |
|---|---|---|
| `project` | string, 1–8000 characters | no |
| `limit` | integer > 0 | no |

Example arguments:

```json
{"project":"billing","limit":5}
```

## store_stats

Counts by status, type and age.

Example arguments:

```json
{}
```

## get_config

Read the store settings.

Example arguments:

```json
{}
```

## list_trash

List removed items.

Example arguments:

```json
{}
```

## restore_trash

Put a removed item back.

| Argument | Type | Required |
|---|---|---|
| `id` | string, 1–8000 characters | yes |

Example arguments:

```json
{"id":"xb081f3dc"}
```
