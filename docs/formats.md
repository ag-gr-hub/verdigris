# Store file formats

A store is a folder of plain files. Everything Verdigris knows is in them; the search index beside them can be deleted at any time. This page is the exact grammar, for anyone editing the files by hand, writing a tool that reads them, or reviewing a sync. [Store layout and Git sync](store.md) explains how the folder is organised and synchronised.

## Projects

A project is a folder directly inside the store. Its name is 1 to 100 characters of letters, digits, `.`, `_` and `-`, starting with a letter or digit. A project holds up to three files, each optional:

| File | Holds |
|---|---|
| `summary.md` | Free Markdown: the summary given when the project was created, or `# NAME` when none was. |
| `FINDINGS.md` | Findings, grouped under date headings. |
| `tasks.md` | Tasks as checkboxes, in order. |

Archived projects move, unchanged, to `.archive/NAME/`.

## FINDINGS.md

```text
file      = *( heading / finding / other-line )
heading   = "## " date                       ; date = YYYY-MM-DD
finding   = "- " [ "[" type "] " ] text [ " <!-- " meta " -->" ]
type      = "decision" / "pitfall" / "pattern" / "bug" / "workaround" / "context"
meta      = pair *( " " pair )
pair      = key ":" value                     ; value is percent-encoded, no spaces
```

- A finding is a top-level bullet (`- ` at the start of the line) under a date heading, or anywhere if its comment carries an `id`. The heading gives its date; a bullet outside any date heading takes its date from `date:` in the comment.
- Any other heading ends the current date: bullets under `## Notes`, for example, are not findings unless they carry an ID.
- A tag that is not one of the six types stays part of the text: `- [idea] Try it` is an untyped finding whose text is `[idea] Try it`.
- Text that starts with `[` or `\` gets a leading `\`, so a literal tag at the start of the text is never read back as a type.
- Lines that are not findings, such as paragraphs, nested bullets and other headings, are kept as they are whenever Verdigris rewrites the file.

Metadata keys, in the order Verdigris writes them:

| Key | Value | Meaning |
|---|---|---|
| `id` | `f` and 8 hex digits | Stable ID. Missing on a hand-written line: one is derived from the project, the text and how many lines before it have the same text, so it stays the same until the text changes. |
| `source` | text | Where the finding came from: `cli` for the CLI, `web` for the viewer, `import:FILE` for `vg import-md`, or the label given with `--source` or the MCP `source` argument. |
| `status` | `active`, `superseded`, `retracted`, `contradicted` | Missing means active. |
| `supersededBy` | finding ID | The newer finding that replaced this one. |
| `contradicts` | finding IDs, comma-separated | Findings in conflict with this one. |
| `reason` | text | Why it was retracted or contradicted. |
| `changed` | date | When it was superseded or retracted. Retention expiry counts from here. |
| `pinned` | `1` | A truth: it never loses weight with age. |
| `review` | `pending` | Waiting for review. |
| `suggested` | `1` | Suggested by an agent and not yet approved: left out of search and the hooks. Always comes with `review:pending`. |
| `confidence` | 0 to 1 | The confidence it was recorded with. |
| `paths` | paths, comma-separated | Files or folders the finding is about, relative to the top of the project's repository, with `/` between folders. Never absolute, never with `..`. A comma or `%` inside a path is escaped before the list is joined. |
| `commit` | 7 to 40 hex digits | The commit the finding was true at. Linked findings are checked from here to `HEAD`. |
| `date` | date | Its date, for a finding outside a date heading. |

Unknown keys are kept, after the known ones, when the line is rewritten. A `/` in a value is written as it is rather than as `%2F`, so paths stay readable.

`.repos.json` at the top of the store maps each project to its repository on this machine, as an absolute path. It is listed in the store's `.gitignore`, so it is never synced: each machine has its own.

> [!NOTE]
> Keep the comment when you edit a line by hand. Without it the line still works, but it gets a new ID derived from its text, and loses its state: a retracted finding would come back as active.

## tasks.md

```text
task = "- [" ( " " / "x" / "X" ) "] " text [ " <!-- " meta " -->" ]
```

Every checkbox line is a task, in file order, wherever it appears. Metadata keys are `id` (`t` and 8 hex digits, derived like a finding's when missing), `date` (when it was added) and `done` (when it was completed). Other lines are kept.

## Sessions

Each session is one JSON file, `.sessions/ID.json`, with `id` (`s` and 8 hex digits), `started` (an ISO timestamp), and when present `project`, `ended` and `summary`. A session with no `ended` is open.

## Trash

Removing a finding, task or project moves it under `.trash/`. Every entry has an `id` (`x` and 8 hex digits), its `kind`, the `project`, a short `label` and the `removed` timestamp, plus what is needed to put it back exactly:

- a finding or task is one file, `.trash/ID.json`, holding the record, its metadata comment as key and value pairs, and its position in the file;
- a project is the same `.trash/ID.json`, plus its whole folder moved unchanged to `.trash/ID/files/`.

The trash is not synced. Pruning deletes entries older than `retentionDays`.

## config.json

An object holding only the settings you changed; the rest take their defaults. Nested keys are nested objects: `hook.maxResults` is `{"hook": {"maxResults": 4}}`. [Configuration](configuration.md) lists every key.

## A worked example

This example comes from running the CLI against a throwaway store, so it shows exactly what the commands write. IDs, dates and paths are stand-ins.

<!-- generated:store-example -->
The store after recording two decisions (the first superseded by the second, which is pinned), a low-confidence finding waiting for review, two pitfalls in conflict, three tasks (one done, one removed), one ended session and one setting:

```text
~/.verdigris/
  .sessions
  .sessions/sec18eac8.json
  .trash
  .trash/xec31682f.json
  billing
  billing/FINDINGS.md
  billing/summary.md
  billing/tasks.md
  config.json
```

`billing/summary.md`

```markdown
Invoice reconciliation. Settlement files arrive from the bank each night.
```

`billing/FINDINGS.md`

```markdown
# billing findings

## 2026-03-04

- [decision] Reconcile invoices after settlement <!-- id:fe4ab4e3b source:cli status:superseded supersededBy:f625e0f64 changed:2026-03-04 -->
- [decision] Reconcile invoices nightly at 02:00 UTC <!-- id:f625e0f64 source:cli status:active pinned:1 -->
- [context] Settlement files may arrive on Sundays <!-- id:f608cdb52 source:cli status:active review:pending confidence:0.3 -->
- [pitfall] Card retries count against the issuer limit <!-- id:fb6e12885 source:incident-142 status:contradicted contradicts:f3efda6ee reason:The%20card%20network%20docs%20say%20otherwise -->
- [pitfall] Retries are free <!-- id:f3efda6ee source:cli status:contradicted contradicts:fb6e12885 reason:The%20card%20network%20docs%20say%20otherwise -->
```

`billing/tasks.md`

```markdown
# billing tasks

- [x] Check settlement dates <!-- id:t3e6558d0 date:2026-03-04 done:2026-03-04 -->
- [ ] Write the reconciliation runbook <!-- id:td5fa38a1 date:2026-03-04 -->
```

`.sessions/sec18eac8.json`

```json
{
  "id": "sec18eac8",
  "started": "2026-03-04T09:30:14.000Z",
  "project": "billing",
  "ended": "2026-03-04T09:30:15.000Z",
  "summary": "Schedule settled; runbook next."
}
```

`.trash/xec31682f.json`

```json
{
  "id": "xec31682f",
  "kind": "task",
  "project": "billing",
  "label": "Temporary task",
  "removed": "2026-03-04T09:30:13.000Z",
  "task": {
    "id": "tef46a230",
    "project": "billing",
    "text": "Temporary task",
    "done": false,
    "created": "2026-03-04"
  },
  "meta": [
    [
      "id",
      "tef46a230"
    ],
    [
      "date",
      "2026-03-04"
    ]
  ],
  "position": 2
}
```

`config.json`

```json
{
  "retentionDays": 60
}
```
<!-- /generated:store-example -->

Things to notice:

- The superseded decision keeps its line, with `status:superseded`, the newer ID and the date it changed.
- The low-confidence finding carries `review:pending` and its confidence until someone approves it.
- Both sides of a conflict are marked `contradicted` and list each other in `contradicts`, with the reason.
- The removed task is gone from `tasks.md`; its line waits in the trash entry.

[Store layout and Git sync](store.md) · [Concepts](concepts.md)
