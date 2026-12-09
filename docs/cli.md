# CLI reference

Use `vg` or `verdigris` from a shell. Quote prose containing spaces. Uppercase words stand for your own names, IDs and text. Square brackets mark optional arguments. Copy record IDs from the returned object when scripting.

`vg --help` (or `-h`) prints the command list. `vg help project` lists a family, and `vg finding edit --help` describes one operation. `vg --version` (or `-v`) prints the package version. The original `vg add-project NAME [SUMMARY]` spelling remains available alongside `vg project add`. The list aliases `vg config list` and `vg trash list` are also accepted.

<!-- generated:cli-table -->
| Command | Effect |
|---|---|
| [`vg init`](#vg-init) | Create the store and wire up the MCP server and hooks. |
| [`vg install`](#vg-install) | Add the MCP server, and hooks where supported, to an agent; previews unless --apply. |
| [`vg status`](#vg-status) | Store overview: projects, findings, review queue, index and git. |
| [`vg stats`](#vg-stats) | Counts by status, type and age. |
| [`vg open`](#vg-open) | Start the web viewer and open it in a browser. |
| [`vg web`](#vg-web) | Start the web viewer. |
| [`vg tui`](#vg-tui) | Browse and search findings in the terminal. |
| [`vg import-md`](#vg-import-md) | Import findings and tasks from Markdown files or folders (previews unless --apply). |
| [`vg projects`](#vg-projects) | List projects, one per line. |
| [`vg project add`](#vg-project-add) | Create a project. |
| [`vg project show`](#vg-project-show) | Summary and counts for one project. |
| [`vg project summary`](#vg-project-summary) | Print the summary, or replace it (- reads stdin). |
| [`vg project rename`](#vg-project-rename) | Rename a project. |
| [`vg project repo`](#vg-project-repo) | Show or set the Git repository the project's linked findings are checked against. |
| [`vg project archive`](#vg-project-archive) | Hide a project from search, hooks and the viewer. |
| [`vg project unarchive`](#vg-project-unarchive) | Bring an archived project back. |
| [`vg project delete`](#vg-project-delete) | Move a project to the trash. |
| [`vg project export`](#vg-project-export) | Write the project as JSON. |
| [`vg project import`](#vg-project-import) | Load a project from an export. |
| [`vg add-finding`](#vg-add-finding) | Record a finding; refuses one already there and warns of one that reads the same. |
| [`vg findings`](#vg-findings) | List findings. |
| [`vg finding show`](#vg-finding-show) | One finding with its supersede history. |
| [`vg finding edit`](#vg-finding-edit) | Change text or type, or the files and commit it is linked to. |
| [`vg finding pin`](#vg-finding-pin) | Make a finding a truth that never decays. |
| [`vg finding unpin`](#vg-finding-unpin) | Let a pinned finding decay again. |
| [`vg finding reinstate`](#vg-finding-reinstate) | Make a superseded, retracted or contradicted finding active. |
| [`vg finding remove`](#vg-finding-remove) | Move a finding to the trash. |
| [`vg supersede`](#vg-supersede) | Mark a finding replaced by a newer one. |
| [`vg retract`](#vg-retract) | Withdraw a finding. |
| [`vg contradict`](#vg-contradict) | Mark two findings in conflict. |
| [`vg suggest`](#vg-suggest) | Suggest a finding: it waits in the review queue until approved. |
| [`vg review`](#vg-review) | List findings waiting for review. |
| [`vg review approve`](#vg-review-approve) | Keep it; a contradicted finding wins its conflict. |
| [`vg review reject`](#vg-review-reject) | Retract it. |
| [`vg search`](#vg-search) | Search findings, summaries and tasks. |
| [`vg tasks list`](#vg-tasks-list) | List tasks in order. |
| [`vg tasks add`](#vg-tasks-add) | Add a task. |
| [`vg tasks done`](#vg-tasks-done) | Complete a task. |
| [`vg tasks reopen`](#vg-tasks-reopen) | Open a completed task again. |
| [`vg tasks edit`](#vg-tasks-edit) | Change task text. |
| [`vg tasks move`](#vg-tasks-move) | Move a task to a position, counting from 1. |
| [`vg tasks remove`](#vg-tasks-remove) | Move a task to the trash. |
| [`vg session start`](#vg-session-start) | Start a session and print the prior summary. |
| [`vg session end`](#vg-session-end) | Close a session with a summary, optionally suggesting findings for review. |
| [`vg session list`](#vg-session-list) | List sessions, newest first. |
| [`vg trash`](#vg-trash) | List removed items. |
| [`vg trash restore`](#vg-trash-restore) | Put a removed item back. |
| [`vg trash empty`](#vg-trash-empty) | Delete everything in the trash for good. |
| [`vg prune`](#vg-prune) | Drop trash and ended sessions older than the retention window. |
| [`vg maintain`](#vg-maintain) | Apply retention: archive quiet projects, expire withdrawn findings, prune (previews unless --apply). |
| [`vg config`](#vg-config) | Show every setting. |
| [`vg config get`](#vg-config-get) | Show one setting. |
| [`vg config set`](#vg-config-set) | Change a setting. |
| [`vg config unset`](#vg-config-unset) | Return a setting to its default. |
| [`vg completion`](#vg-completion) | Print a shell completion script. |
| [`vg sync`](#vg-sync) | Run maintenance, then commit, pull and push the store. |
| [`vg reindex`](#vg-reindex) | Rebuild the search index. |
| [`vg doctor`](#vg-doctor) | Check the store and index. |
| [`vg mcp`](#vg-mcp) | Run the MCP server on stdio. |
| [`vg hook`](#vg-hook) | Run a host hook (reads JSON on stdin). |
<!-- /generated:cli-table -->

The [commands](#commands) section below has each command's options and a real `--json` result. It, the table above and the option and exit code tables are generated from the CLI's own tables and from runs against a throwaway store, so they match the code.

## Options

Every command accepts `--json` and `--help`. The options a command takes are listed with it.

<!-- generated:cli-options -->
| Option | Meaning |
|---|---|
| `--help`, `-h` | Print help for the command instead of running it. |
| `--json` | Print machine-readable JSON on standard output, and errors as JSON on standard error. |
| `--apply` | Write the previewed changes. Without it the command only reports what it would do. |
| `--yes`, `-y` | Skip the confirmation prompt. |
| `--port` | Loopback port to listen on. 0 picks a free port. |
| `--no-open` | Do not open a browser. |
| `--type` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--status` | Finding status: active, superseded, retracted or contradicted. |
| `--project` | Limit to one project. |
| `--settings` | Host settings file to preview or merge the prompt and session-start hooks into. |
| `--mcp-config` | MCP configuration file to write the server definition to. Defaults to the workspace .mcp.json. |
| `--limit` | Most results to return. |
| `--history` | Include superseded and retracted findings. |
| `--exact` | Match only the words typed: no abbreviations, synonyms or typo matching. |
| `--pinned` | Only pinned findings. |
| `--archived` | List archived projects instead. |
| `--confidence` | Confidence from 0 to 1. Below the reviewBelow setting the finding waits for review. |
| `--source` | Where the finding came from, stored with it. Defaults to cli. |
| `--text` | New text for the finding. |
| `--as` | Import under this project name. |
| `--merge` | Merge into an existing project, skipping record IDs it already has. |
| `--out` | Write to this file instead of standard output. |
| `--version`, `-v` | Print the package version. |
| `--scope` | Where to install: project (the current folder) or user (your home folder). |
| `--dry-run` | Report what would happen without committing, merging or pushing. |
| `--list` | List the clients vg install knows. |
| `--rules` | Also add a short instructions snippet to the client's rules file. |
| `--suggest` | A finding to suggest for review, as TEXT or "[type] TEXT". Repeat it for several. Suggestions stay out of search until approved. |
| `--capture` | Also add a stop hook that asks the agent, once per session, to suggest findings for review. Claude Code only. |
| `--force` | Record a finding even though one that reads the same is already there. An identical one is still refused. |
| `--supersedes` | Record the finding as the replacement for this finding ID, which becomes superseded. |
| `--path` | A file or folder the finding is about, relative to the current folder inside the project's repository, or to the repository's top. Repeat it for several. |
| `--commit` | The commit the finding was true at. Defaults to HEAD of the project's repository when one is known; HEAD links at the current commit. |
| `--unlink` | Remove the finding's links to files and a commit. |
| `--clear` | Forget the project's repository on this machine. |
<!-- /generated:cli-options -->

## Importing Markdown notes

`vg import-md` turns notes you already keep into findings and tasks. Give it one or more `.md` files or folders; folders are read recursively, skipping hidden folders and `node_modules`. It previews what it would add, and writes nothing until you pass `--apply`. The project is created if it does not exist.

- Each list item or paragraph becomes a finding. Indented lines and nested items join the item above them.
- Checkbox items, `- [ ]` and `- [x]`, become open and completed tasks.
- A heading such as `## 2026-03-04` dates the items under it. A heading such as `## Pitfalls`, `## Decisions`, `## Bugs`, `## Patterns`, `## Workarounds` or `## Context` types them until the next heading at the same level. Otherwise an item is dated from the file's modification time.
- An item that starts with `[pitfall]`, `Pitfall:` or `2026-03-04:` sets its own type or date. `--type` sets the type of anything left untyped.
- Code blocks, tables, front matter and HTML comments are skipped.
- Findings files that put typed bullets with an ID comment under date headings, as some other memory tools do, are recognised. Their entries marked superseded or retracted, struck through, or folded into `<details>` are left out and counted.
- Items whose text is already in the project, as a finding or a task, are skipped, so running the import again adds nothing. Each imported finding records `import:` and the file it came from as its source.

```sh
vg import-md billing ~/notes/billing.md
vg import-md ingest ./docs/decisions ./FINDINGS.md --apply
```

## Terminal dashboard

`vg tui` shows projects on the left and their active findings on the right, newest first, with counts of findings, open tasks and items waiting for review. It uses no extra packages and redraws in the terminal's alternate screen, so your scrollback is left as it was.

| Key | Effect |
|---|---|
| Up, Down, `j`, `k`, Page Up, Page Down, Home, End | Move in the focused pane |
| Tab, Left, Right | Switch between projects and findings |
| Enter | Open the selected finding with its details, history and conflicts |
| `/` | Search; Enter runs it, Escape cancels or clears it |
| Escape | Leave a finding or clear the search |
| `r` | Reload from the store |
| `q`, Ctrl+C | Quit |

Colour follows the same rules as the rest of the CLI. In scripts, use `vg findings` or `vg search` instead.

## Scripting

Use `--json` for records, collections and mutation acknowledgements. Commands that change something without returning a record print `{"ok":true}`. Tool and hook streams retain their own protocols. Help and shell completions emit text intended for people or a shell. `vg --version --json` prints `{"version":"…"}`.

With `--json`, `vg init` reports the store path, whether it created the Git repository or its first commit, and each configuration file with its state: `preview` with the content it would write, `written` with any backup path after `--apply`, or `unchanged`.

```sh
vg init --settings settings.json --json
```

An error under `--json` is an object on standard error, and nothing is written to standard output. The `code` matches the exit status, as listed in [exit codes](#exit-codes).

Messages name what was wrong, such as the project, the finding or task ID, the setting, or the file, and never print where anything lives on disk. A Git failure reports Git's own reason with any paths replaced by `[path]`. One exception to the rule above: `vg sync` that stops on a conflict prints its full report, including the files involved, to standard output and exits with 5.

Set `NO_COLOR=1` to disable colour. Piped output normally omits colour. `FORCE_COLOR=1` enables it unless a nonempty `NO_COLOR` is set.

Task positions count from 1. Finding types are decision, pattern, pitfall, bug, workaround and context. Use `none` on edit to clear the type. Status filters accept active, superseded, retracted and contradicted. Use `--history` to include withdrawn or replaced findings. Search limits must be positive integers.

For project deletion, an interactive prompt asks for the project name. Emptying a nonempty trash asks for confirmation. Use `--yes` or `-y` for unattended operation when you intend the change. Project export with `--out` replaces the named output file. For import or summary input from a pipe, use a single dash as the filename or text.

## Exit codes

<!-- generated:cli-exit-codes -->
| Code | `error.code` with `--json` | Meaning |
|---:|---|---|
| 0 |  | Success. |
| 1 | `failure` | The operation failed, for example a Git or file system error. |
| 2 | `usage` | Wrong arguments, an unknown command or option, or a refused confirmation. |
| 3 | `not_found` | The project, finding, task, session or trash entry does not exist. |
| 4 | `invalid` | A value was rejected: a type, status, confidence, setting or import. |
| 5 | `conflict` | A sync conflict, or the store is locked by another process. |

With `--json`, a failure prints one object on standard error. For example, `vg finding show billing f00000000 --json` exits with 3 and prints:

```json
{
  "ok": false,
  "error": {
    "code": "not_found",
    "exit": 3,
    "message": "Finding fa2a3d5fe not found in billing."
  }
}
```
<!-- /generated:cli-exit-codes -->

## Commands

<!-- generated:cli-commands -->
### vg init

```text
vg init [--apply] [--mcp-config FILE] [--settings FILE]
```

Create the store and wire up the MCP server and hooks.

| Option | Meaning |
|---|---|
| `--apply` | Write the previewed changes. Without it the command only reports what it would do. |
| `--mcp-config FILE` | MCP configuration file to write the server definition to. Defaults to the workspace .mcp.json. |
| `--settings FILE` | Host settings file to preview or merge the prompt and session-start hooks into. |

Output of `vg init --json`:

```json
{
  "store": "~/.verdigris",
  "git": {
    "created": true,
    "committed": true
  },
  "applied": false,
  "files": [
    {
      "path": "~/work/billing/.mcp.json",
      "state": "preview",
      "create": true,
      "changes": [
        {
          "key": "mcpServers",
          "path": [
            "mcpServers"
          ],
          "value": {
            "verdigris": {
              "command": "verdigris",
              "args": [
                "mcp"
              ]
            }
          }
        }
      ]
    }
  ]
}
```

### vg install

```text
vg install CLIENT [--scope project|user] [--rules] [--capture] [--apply] | --list
```

Add the MCP server, and hooks where supported, to an agent; previews unless --apply.

| Option | Meaning |
|---|---|
| `--scope project\|user` | Where to install: project (the current folder) or user (your home folder). |
| `--rules` | Also add a short instructions snippet to the client's rules file. |
| `--capture` | Also add a stop hook that asks the agent, once per session, to suggest findings for review. Claude Code only. |
| `--apply` | Write the previewed changes. Without it the command only reports what it would do. |
| `--list` | List the clients vg install knows. |

Output of `vg install claude --json`:

```json
{
  "client": "claude",
  "scope": "project",
  "applied": false,
  "files": [
    {
      "path": "~/work/billing/.mcp.json",
      "state": "preview",
      "create": true,
      "changes": [
        {
          "key": "mcpServers",
          "path": [
            "mcpServers"
          ],
          "value": {
            "verdigris": {
              "command": "verdigris",
              "args": [
                "mcp"
              ]
            }
          }
        }
      ]
    },
    {
      "path": "~/work/billing/.claude/settings.json",
      "state": "preview",
      "create": true,
      "changes": [
        {
          "key": "hooks",
          "path": [
            "hooks"
          ],
          "value": {
            "UserPromptSubmit": [
              {
                "hooks": [
…
```

### vg status

```text
vg status
```

Store overview: projects, findings, review queue, index and git.

Output of `vg status --json`:

```json
{
  "store": "~/.verdigris",
  "projects": 1,
  "archived": 0,
  "findings": {
    "total": 8,
    "byStatus": {
      "active": 4,
      "superseded": 0,
      "retracted": 2,
      "contradicted": 2
    },
    "byType": {
      "decision": 3,
      "pitfall": 1,
      "pattern": 1,
      "bug": 0,
      "workaround": 0,
      "context": 2,
      "untyped": 1
    },
    "pinned": 0,
    "review": 2,
    "byAge": {
      "fresh": 8,
      "recent": 0,
      "weathering": 0,
      "settled": 0
    },
    "oldest": "2026-03-04",
    "newest": "2026-03-04"
  },
  "tasks": {
    "open": 2,
    "done": 0
  },
  "sessions": {
    "total": 1,
    "open": 0
  },
…
```

### vg stats

```text
vg stats
```

Counts by status, type and age.

Output of `vg stats --json`:

```json
{
  "projects": 1,
  "archived": 0,
  "findings": {
    "total": 8,
    "byStatus": {
      "active": 4,
      "superseded": 0,
      "retracted": 2,
      "contradicted": 2
    },
    "byType": {
      "decision": 3,
      "pitfall": 1,
      "pattern": 1,
      "bug": 0,
      "workaround": 0,
      "context": 2,
      "untyped": 1
    },
    "pinned": 0,
    "review": 2,
    "byAge": {
      "fresh": 8,
      "recent": 0,
      "weathering": 0,
      "settled": 0
    },
    "oldest": "2026-03-04",
    "newest": "2026-03-04"
  },
  "tasks": {
    "open": 2,
    "done": 0
  },
  "sessions": {
    "total": 1,
    "open": 0
  },
  "trash": 0
…
```

### vg open

```text
vg open [--port N]
```

Start the web viewer and open it in a browser.

| Option | Meaning |
|---|---|
| `--port N` | Loopback port to listen on. 0 picks a free port. |

Starts the viewer and opens a browser; it keeps running until Ctrl+C. With `--json` it prints `{"url":…,"port":…}` once the server listens.

### vg web

```text
vg web [--port N] [--no-open]
```

Start the web viewer.

| Option | Meaning |
|---|---|
| `--port N` | Loopback port to listen on. 0 picks a free port. |
| `--no-open` | Do not open a browser. |

Starts the viewer and keeps running until Ctrl+C. With `--json` it prints `{"url":…,"port":…}` once the server listens.

### vg tui

```text
vg tui
```

Browse and search findings in the terminal.

Interactive only: it needs a terminal and refuses to start when standard input or output is redirected.

### vg import-md

```text
vg import-md PROJECT PATH... [--type T] [--apply]
```

Import findings and tasks from Markdown files or folders (previews unless --apply).

| Option | Meaning |
|---|---|
| `--type T` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--apply` | Write the previewed changes. Without it the command only reports what it would do. |

Output of `vg import-md billing notes.md --json`:

```json
{
  "project": "billing",
  "applied": false,
  "created": false,
  "files": [
    {
      "file": "notes.md",
      "format": "markdown",
      "findings": 1,
      "tasks": 1,
      "duplicates": 0,
      "withdrawn": 0
    }
  ],
  "findings": [
    {
      "text": "Card retries on the same day count against the issuer limit.",
      "type": "pitfall",
      "created": "2026-03-04",
      "file": "notes.md",
      "line": 5
    }
  ],
  "tasks": [
    {
      "text": "Write the reconciliation runbook",
      "done": false,
      "file": "notes.md",
      "line": 7
    }
  ],
  "duplicates": 0,
  "withdrawn": 0,
  "similar": []
}
```

### vg projects

```text
vg projects [--archived]
```

List projects, one per line.

| Option | Meaning |
|---|---|
| `--archived` | List archived projects instead. |

Output of `vg projects --archived --json`:

```json
[
  "billing-trial"
]
```

### vg project add

```text
vg project add NAME [SUMMARY]
```

Create a project.

Output of `vg project add billing "Invoice reconciliation" --json`:

```json
{
  "ok": true,
  "project": "billing"
}
```

### vg project show

```text
vg project show NAME
```

Summary and counts for one project.

Output of `vg project show billing --json`:

```json
{
  "name": "billing",
  "summary": "Invoice reconciliation\n",
  "findings": 6,
  "pinned": 0,
  "review": 4,
  "repo": null,
  "openTasks": 1,
  "doneTasks": 0
}
```

### vg project summary

```text
vg project summary NAME [TEXT|-]
```

Print the summary, or replace it (- reads stdin).

Output of `vg project summary billing "Invoice reconciliation and settlement files." --json`:

```json
{
  "ok": true,
  "project": "billing"
}
```

### vg project rename

```text
vg project rename OLD NEW
```

Rename a project.

Output of `vg project rename billing-copy billing-trial --json`:

```json
{
  "ok": true,
  "project": "billing-trial"
}
```

### vg project repo

```text
vg project repo NAME [FOLDER] [--clear]
```

Show or set the Git repository the project's linked findings are checked against.

| Option | Meaning |
|---|---|
| `--clear` | Forget the project's repository on this machine. |

### vg project archive

```text
vg project archive NAME
```

Hide a project from search, hooks and the viewer.

Output of `vg project archive billing-trial --json`:

```json
{
  "ok": true,
  "project": "billing-trial"
}
```

### vg project unarchive

```text
vg project unarchive NAME
```

Bring an archived project back.

Output of `vg project unarchive billing-trial --json`:

```json
{
  "ok": true,
  "project": "billing-trial"
}
```

### vg project delete

```text
vg project delete NAME [--yes]
```

Move a project to the trash.

| Option | Meaning |
|---|---|
| `--yes` | Skip the confirmation prompt. |

Output of `vg project delete billing-trial --yes --json`:

```json
{
  "ok": true,
  "trash": {
    "id": "x96a610ae",
    "kind": "project",
    "project": "billing-trial",
    "label": "billing-trial (8 findings)",
    "removed": "2026-03-04T09:30:42.000Z"
  }
}
```

### vg project export

```text
vg project export NAME [--out FILE]
```

Write the project as JSON.

| Option | Meaning |
|---|---|
| `--out FILE` | Write to this file instead of standard output. |

Output of `vg project export billing --out billing.json --json`:

```json
{
  "ok": true,
  "project": "billing"
}
```

### vg project import

```text
vg project import FILE|- [--as NAME] [--merge]
```

Load a project from an export.

| Option | Meaning |
|---|---|
| `--as NAME` | Import under this project name. |
| `--merge` | Merge into an existing project, skipping record IDs it already has. |

Output of `vg project import billing.json --as billing-copy --json`:

```json
{
  "project": "billing-copy",
  "findings": 8,
  "tasks": 1,
  "skipped": 0,
  "duplicates": [],
  "similar": []
}
```

### vg add-finding

```text
vg add-finding PROJECT TEXT [--type TYPE] [--confidence N] [--source LABEL] [--path FILE]... [--commit SHA] [--force] [--supersedes ID]
```

Record a finding; refuses one already there and warns of one that reads the same.

| Option | Meaning |
|---|---|
| `--type TYPE` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--confidence N` | Confidence from 0 to 1. Below the reviewBelow setting the finding waits for review. |
| `--source LABEL` | Where the finding came from, stored with it. Defaults to cli. |
| `--path FILE` | A file or folder the finding is about, relative to the current folder inside the project's repository, or to the repository's top. Repeat it for several. |
| `--commit SHA` | The commit the finding was true at. Defaults to HEAD of the project's repository when one is known; HEAD links at the current commit. |
| `--force` | Record a finding even though one that reads the same is already there. An identical one is still refused. |
| `--supersedes ID` | Record the finding as the replacement for this finding ID, which becomes superseded. |

Output of `vg add-finding billing "Reconcile invoices after settlement" --type decision --json`:

```json
{
  "id": "f865ab0d3",
  "project": "billing",
  "text": "Reconcile invoices after settlement",
  "status": "active",
  "created": "2026-03-04",
  "type": "decision",
  "source": "cli"
}
```

### vg findings

```text
vg findings PROJECT [--status STATUS] [--type TYPE] [--pinned] [--history]
```

List findings.

| Option | Meaning |
|---|---|
| `--status STATUS` | Finding status: active, superseded, retracted or contradicted. |
| `--type TYPE` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--pinned` | Only pinned findings. |
| `--history` | Include superseded and retracted findings. |

Output of `vg findings billing --json`:

```json
[
  {
    "id": "f865ab0d3",
    "project": "billing",
    "text": "Reconcile invoices after settlement",
    "status": "active",
    "created": "2026-03-04",
    "type": "decision",
    "source": "cli"
  }
]
```

### vg finding show

```text
vg finding show PROJECT ID
```

One finding with its supersede history.

Output of `vg finding show billing fe4ab4e3b --json`:

```json
{
  "finding": {
    "id": "fe4ab4e3b",
    "project": "billing",
    "text": "Reconcile invoices nightly at 02:00 UTC",
    "status": "active",
    "created": "2026-03-04",
    "type": "decision",
    "source": "cli"
  },
  "history": [
    {
      "id": "f865ab0d3",
      "project": "billing",
      "text": "Reconcile invoices after settlement",
      "status": "superseded",
      "created": "2026-03-04",
      "type": "decision",
      "source": "cli",
      "supersededBy": "fe4ab4e3b"
    },
    {
      "id": "fe4ab4e3b",
      "project": "billing",
      "text": "Reconcile invoices nightly at 02:00 UTC",
      "status": "active",
      "created": "2026-03-04",
      "type": "decision",
      "source": "cli"
    }
  ],
  "contradicts": []
}
```

### vg finding edit

```text
vg finding edit PROJECT ID [--text TEXT] [--type TYPE|none] [--path FILE]... [--commit SHA|HEAD] [--unlink]
```

Change text or type, or the files and commit it is linked to.

| Option | Meaning |
|---|---|
| `--text TEXT` | New text for the finding. |
| `--type TYPE\|none` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--path FILE` | A file or folder the finding is about, relative to the current folder inside the project's repository, or to the repository's top. Repeat it for several. |
| `--commit SHA\|HEAD` | The commit the finding was true at. Defaults to HEAD of the project's repository when one is known; HEAD links at the current commit. |
| `--unlink` | Remove the finding's links to files and a commit. |

Output of `vg finding edit billing f3f524cdc --text "Settlement files may arrive on Sundays and bank holidays" --json`:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays and bank holidays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "source": "cli",
  "confidence": 0.3
}
```

### vg finding pin

```text
vg finding pin PROJECT ID
```

Make a finding a truth that never decays.

Output of `vg finding pin billing f3f524cdc --json`:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "source": "cli",
  "confidence": 0.3,
  "pinned": true
}
```

### vg finding unpin

```text
vg finding unpin PROJECT ID
```

Let a pinned finding decay again.

Output of `vg finding unpin billing f3f524cdc --json`:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "source": "cli",
  "confidence": 0.3
}
```

### vg finding reinstate

```text
vg finding reinstate PROJECT ID
```

Make a superseded, retracted or contradicted finding active.

Output of `vg finding reinstate billing f865ab0d3 --json`:

```json
{
  "id": "f865ab0d3",
  "project": "billing",
  "text": "Reconcile invoices after settlement",
  "status": "active",
  "created": "2026-03-04",
  "type": "decision",
  "source": "cli"
}
```

### vg finding remove

```text
vg finding remove PROJECT ID
```

Move a finding to the trash.

Output of `vg finding remove billing fa6285653 --json`:

```json
{
  "ok": true,
  "trash": {
    "id": "xae010e6f",
    "kind": "finding",
    "project": "billing",
    "label": "Draft note to discard",
    "removed": "2026-03-04T09:30:48.000Z"
  }
}
```

### vg supersede

```text
vg supersede PROJECT ID BY_ID
```

Mark a finding replaced by a newer one.

Output of `vg supersede billing f865ab0d3 fe4ab4e3b --json`:

```json
{
  "ok": true,
  "id": "f865ab0d3"
}
```

### vg retract

```text
vg retract PROJECT ID REASON
```

Withdraw a finding.

Output of `vg retract billing fb6e12885 "Spelling; recorded again below" --json`:

```json
{
  "ok": true,
  "id": "fb6e12885"
}
```

### vg contradict

```text
vg contradict PROJECT ID OTHER_ID REASON
```

Mark two findings in conflict.

Output of `vg contradict billing f625e0f64 fe4ab4e3b "Two schedules cannot both hold" --json`:

```json
{
  "ok": true,
  "id": "f625e0f64"
}
```

### vg suggest

```text
vg suggest PROJECT TEXT [--type TYPE] [--source LABEL]
```

Suggest a finding: it waits in the review queue until approved.

| Option | Meaning |
|---|---|
| `--type TYPE` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--source LABEL` | Where the finding came from, stored with it. Defaults to cli. |

Output of `vg suggest billing "Statements close on the 25th" --type context --json`:

```json
{
  "suggested": [
    {
      "id": "f07de662a",
      "project": "billing",
      "text": "Statements close on the 25th",
      "status": "active",
      "created": "2026-03-04",
      "type": "context",
      "source": "cli",
      "review": true,
      "suggested": true
    }
  ],
  "skipped": []
}
```

### vg review

```text
vg review [PROJECT]
```

List findings waiting for review.

Output of `vg review billing --json`:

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
      "source": "cli",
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

### vg review approve

```text
vg review approve PROJECT ID
```

Keep it; a contradicted finding wins its conflict.

Output of `vg review approve billing f3f524cdc --json`:

```json
{
  "id": "f3f524cdc",
  "project": "billing",
  "text": "Settlement files may arrive on Sundays",
  "status": "active",
  "created": "2026-03-04",
  "type": "context",
  "source": "cli",
  "confidence": 0.3
}
```

### vg review reject

```text
vg review reject PROJECT ID [REASON]
```

Retract it.

Output of `vg review reject billing f608cdb52 "Refunds take two days" --json`:

```json
{
  "id": "f608cdb52",
  "project": "billing",
  "text": "Refunds settle instantly",
  "status": "retracted",
  "created": "2026-03-04",
  "source": "cli",
  "reason": "Refunds take two days",
  "confidence": 0.2
}
```

### vg search

```text
vg search QUERY [--project P] [--type TYPE] [--status STATUS] [--limit N] [--history] [--exact]
```

Search findings, summaries and tasks.

| Option | Meaning |
|---|---|
| `--project P` | Limit to one project. |
| `--type TYPE` | Finding type: decision, pitfall, pattern, bug, workaround or context. |
| `--status STATUS` | Finding status: active, superseded, retracted or contradicted. |
| `--limit N` | Most results to return. |
| `--history` | Include superseded and retracted findings. |
| `--exact` | Match only the words typed: no abbreviations, synonyms or typo matching. |

Output of `vg search after --project billing --type decision --exact --json`:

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
  }
]
```

### vg tasks list

```text
vg tasks list PROJECT
```

List tasks in order.

Output of `vg tasks list billing --json`:

```json
[
  {
    "id": "t8a37b83c",
    "project": "billing",
    "text": "Check settlement dates",
    "done": false,
    "created": "2026-03-04"
  }
]
```

### vg tasks add

```text
vg tasks add PROJECT TEXT
```

Add a task.

Output of `vg tasks add billing "Check settlement dates" --json`:

```json
{
  "id": "t8a37b83c",
  "project": "billing",
  "text": "Check settlement dates",
  "done": false,
  "created": "2026-03-04"
}
```

### vg tasks done

```text
vg tasks done PROJECT ID
```

Complete a task.

Output of `vg tasks done billing t8a37b83c --json`:

```json
{
  "ok": true,
  "id": "t8a37b83c"
}
```

### vg tasks reopen

```text
vg tasks reopen PROJECT ID
```

Open a completed task again.

Output of `vg tasks reopen billing t8a37b83c --json`:

```json
{
  "id": "t8a37b83c",
  "project": "billing",
  "text": "Check settlement dates for bank holidays",
  "done": false,
  "created": "2026-03-04"
}
```

### vg tasks edit

```text
vg tasks edit PROJECT ID TEXT
```

Change task text.

Output of `vg tasks edit billing t8a37b83c "Check settlement dates for bank holidays" --json`:

```json
{
  "id": "t8a37b83c",
  "project": "billing",
  "text": "Check settlement dates for bank holidays",
  "done": false,
  "created": "2026-03-04"
}
```

### vg tasks move

```text
vg tasks move PROJECT ID POSITION
```

Move a task to a position, counting from 1.

Output of `vg tasks move billing t8a37b83c 1 --json`:

```json
[
  {
    "id": "t8a37b83c",
    "project": "billing",
    "text": "Check settlement dates for bank holidays",
    "done": false,
    "created": "2026-03-04"
  }
]
```

### vg tasks remove

```text
vg tasks remove PROJECT ID
```

Move a task to the trash.

Output of `vg tasks remove billing t7f7ef9c9 --json`:

```json
{
  "ok": true,
  "trash": {
    "id": "x5e4a4501",
    "kind": "task",
    "project": "billing",
    "label": "Temporary task",
    "removed": "2026-03-04T09:30:44.000Z"
  }
}
```

### vg session start

```text
vg session start [PROJECT]
```

Start a session and print the prior summary.

Output of `vg session start billing --json`:

```json
{
  "session": {
    "id": "s13d28fed",
    "started": "2026-03-04T09:30:29.000Z",
    "project": "billing"
  }
}
```

### vg session end

```text
vg session end ID SUMMARY [--suggest TEXT]...
```

Close a session with a summary, optionally suggesting findings for review.

| Option | Meaning |
|---|---|
| `--suggest TEXT` | A finding to suggest for review, as TEXT or "[type] TEXT". Repeat it for several. Suggestions stay out of search until approved. |

Output of `vg session end s13d28fed "Reconciliation schedule settled; runbook next." --suggest "[pitfall] Settlement files can arrive twice at month end" --json`:

```json
{
  "id": "s13d28fed",
  "suggested": [
    {
      "id": "f0c079a15",
      "project": "billing",
      "text": "Settlement files can arrive twice at month end",
      "status": "active",
      "created": "2026-03-04",
      "type": "pitfall",
      "source": "session:s13d28fed",
      "review": true,
      "suggested": true
    }
  ],
  "skipped": []
}
```

### vg session list

```text
vg session list [--project P]
```

List sessions, newest first.

| Option | Meaning |
|---|---|
| `--project P` | Limit to one project. |

Output of `vg session list --project billing --json`:

```json
[
  {
    "id": "s13d28fed",
    "started": "2026-03-04T09:30:29.000Z",
    "project": "billing",
    "ended": "2026-03-04T09:30:30.000Z",
    "summary": "Reconciliation schedule settled; runbook next."
  }
]
```

### vg trash

```text
vg trash
```

List removed items.

Output of `vg trash --json`:

```json
[
  {
    "id": "x5e4a4501",
    "kind": "task",
    "project": "billing",
    "label": "Temporary task",
    "removed": "2026-03-04T09:30:44.000Z"
  },
  {
    "id": "x96a610ae",
    "kind": "project",
    "project": "billing-trial",
    "label": "billing-trial (8 findings)",
    "removed": "2026-03-04T09:30:42.000Z"
  }
]
```

### vg trash restore

```text
vg trash restore ID
```

Put a removed item back.

Output of `vg trash restore x5e4a4501 --json`:

```json
{
  "ok": true,
  "restored": {
    "id": "x5e4a4501",
    "kind": "task",
    "project": "billing",
    "label": "Temporary task",
    "removed": "2026-03-04T09:30:44.000Z"
  }
}
```

### vg trash empty

```text
vg trash empty [--yes]
```

Delete everything in the trash for good.

| Option | Meaning |
|---|---|
| `--yes` | Skip the confirmation prompt. |

Output of `vg trash empty --yes --json`:

```json
{
  "ok": true,
  "deleted": 2
}
```

### vg prune

```text
vg prune
```

Drop trash and ended sessions older than the retention window.

Output of `vg prune --json`:

```json
{
  "trash": 0,
  "sessions": 0
}
```

### vg maintain

```text
vg maintain [--apply]
```

Apply retention: archive quiet projects, expire withdrawn findings, prune (previews unless --apply).

| Option | Meaning |
|---|---|
| `--apply` | Write the previewed changes. Without it the command only reports what it would do. |

Output of `vg maintain --json`:

```json
{
  "applied": false,
  "archive": [],
  "expire": [],
  "prune": {
    "trash": [],
    "sessions": []
  }
}
```

### vg config

```text
vg config
```

Show every setting.

Output of `vg config --json`:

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

### vg config get

```text
vg config get KEY
```

Show one setting.

Output of `vg config get retentionDays --json`:

```text
60
```

### vg config set

```text
vg config set KEY VALUE
```

Change a setting.

Output of `vg config set retentionDays 60 --json`:

```json
{
  "key": "retentionDays",
  "value": 60
}
```

### vg config unset

```text
vg config unset KEY
```

Return a setting to its default.

Output of `vg config unset retentionDays --json`:

```json
{
  "key": "retentionDays",
  "value": 30
}
```

### vg completion

```text
vg completion bash|zsh|fish
```

Print a shell completion script.

Prints a completion script for the shell, as text.

### vg sync

```text
vg sync [--dry-run]
```

Run maintenance, then commit, pull and push the store.

| Option | Meaning |
|---|---|
| `--dry-run` | Report what would happen without committing, merging or pushing. |

Output of `vg sync --dry-run --json`:

```json
{
  "dryRun": true,
  "maintenance": {
    "applied": false,
    "archive": [],
    "expire": [],
    "prune": {
      "trash": [],
      "sessions": []
    }
  },
  "uncommitted": true,
  "remote": false
}
```

### vg reindex

```text
vg reindex
```

Rebuild the search index.

Output of `vg reindex --json`:

```json
{
  "ok": true
}
```

### vg doctor

```text
vg doctor
```

Check the store and index.

Output of `vg doctor --json`:

```json
{
  "exists": true,
  "readable": true,
  "index": true,
  "ids": true
}
```

### vg mcp

```text
vg mcp
```

Run the MCP server on stdio.

Speaks the Model Context Protocol on standard input and output until the client closes it. See the [MCP reference](mcp.md).

### vg hook

```text
vg hook prompt|session-start|stop
```

Run a host hook (reads JSON on stdin).

With a prompt event on standard input:

```json
{
  "hookSpecificOutput": {
    "hookEventName": "UserPromptSubmit",
    "additionalContext": "billing: Settlement files may arrive on Sundays and bank holidays"
  }
}
```

<!-- /generated:cli-commands -->

[Finding lifecycle](concepts.md) · [Configuration keys](configuration.md) · [Store transfer](store.md)
