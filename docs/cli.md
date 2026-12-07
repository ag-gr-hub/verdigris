# CLI reference

Use `vg` or `verdigris` from a shell. Quote prose containing spaces. Uppercase words stand for your own names, IDs and text. Square brackets mark optional arguments. Copy record IDs from the returned object when scripting.

`vg --help` (or `-h`) prints the command list. `vg help project` lists a family, and `vg finding edit --help` describes one operation. `vg --version` (or `-v`) prints the package version. The original `vg add-project NAME [SUMMARY]` spelling remains available alongside `vg project add`. The list aliases `vg config list` and `vg trash list` are also accepted.

| Command | Effect |
|---|---|
| `vg init [--apply] [--mcp-config FILE] [--settings FILE]` | Create the store and wire up the MCP server and hooks. |
| `vg install CLIENT [--scope project\|user] [--rules] [--apply]` | Add the MCP server, and hooks where the client supports them, to a client's own files. `--rules` also adds a short instructions snippet. Previews unless `--apply`. See [agents](agents.md). |
| `vg install --list` | List the clients `vg install` knows, with scopes, hooks and the date their docs were checked. |
| `vg status` | Store overview: projects, findings, review queue, index and git. |
| `vg stats` | Counts by status, type and age. |
| `vg open [--port N]` | Start the web viewer and open it in a browser. |
| `vg web [--port N] [--no-open]` | Start the web viewer. |
| `vg tui` | Browse projects and findings in the terminal: search, open a finding with its history. Needs an interactive terminal. |
| `vg projects [--archived]` | List projects, one per line. |
| `vg project add NAME [SUMMARY]` | Create a project. |
| `vg project show NAME` | Summary and counts for one project. |
| `vg project summary NAME [TEXT\|-]` | Print the summary, or replace it (- reads stdin). |
| `vg project rename OLD NEW` | Rename a project. |
| `vg project archive NAME` | Hide a project from search, hooks and the viewer. |
| `vg project unarchive NAME` | Bring an archived project back. |
| `vg project delete NAME [--yes]` | Move a project to the trash. |
| `vg project export NAME [--out FILE]` | Write the project as JSON. |
| `vg project import FILE\|- [--as NAME] [--merge]` | Load a project from an export. |
| `vg import-md PROJECT PATH... [--type T] [--apply]` | Read findings and tasks from Markdown files or folders into a project. Previews unless `--apply`. See [importing notes](#importing-markdown-notes). |
| `vg add-finding PROJECT TEXT [--type TYPE] [--confidence N] [--source LABEL]` | Record a finding. |
| `vg findings PROJECT [--status STATUS] [--type TYPE] [--pinned] [--history]` | List findings. |
| `vg finding show PROJECT ID` | One finding with its supersede history. |
| `vg finding edit PROJECT ID [--text TEXT] [--type TYPE\|none]` | Change text or type. |
| `vg finding pin PROJECT ID` | Make a finding a truth that never decays. |
| `vg finding unpin PROJECT ID` | Let a pinned finding decay again. |
| `vg finding reinstate PROJECT ID` | Make a superseded, retracted or contradicted finding active. |
| `vg finding remove PROJECT ID` | Move a finding to the trash. |
| `vg supersede PROJECT ID BY_ID` | Mark a finding replaced by a newer one. |
| `vg retract PROJECT ID REASON` | Withdraw a finding. |
| `vg contradict PROJECT ID OTHER_ID REASON` | Mark two findings in conflict. |
| `vg review [PROJECT]` | List findings waiting for review. |
| `vg review approve PROJECT ID` | Keep the finding and supersede any unresolved opponents. |
| `vg review reject PROJECT ID [REASON]` | Retract it. |
| `vg search QUERY [--project P] [--type TYPE] [--status STATUS] [--limit N] [--history] [--exact]` | Search findings, summaries and tasks. Abbreviations, synonyms and typos are matched unless `--exact`; see [search](concepts.md#types-and-age). |
| `vg tasks list PROJECT` | List tasks in order. |
| `vg tasks add PROJECT TEXT` | Add a task. |
| `vg tasks done PROJECT ID` | Complete a task. |
| `vg tasks reopen PROJECT ID` | Open a completed task again. |
| `vg tasks edit PROJECT ID TEXT` | Change task text. |
| `vg tasks move PROJECT ID POSITION` | Move a task to a position, counting from 1. |
| `vg tasks remove PROJECT ID` | Move a task to the trash. |
| `vg session start [PROJECT]` | Start a session and print the prior summary. |
| `vg session end ID SUMMARY` | Close a session with a summary. |
| `vg session list [--project P]` | List sessions, newest first. |
| `vg trash` | List removed items. |
| `vg trash restore ID` | Put a removed item back. |
| `vg trash empty [--yes]` | Delete everything in the trash for good. |
| `vg prune` | Drop trash and ended sessions older than the retention window. |
| `vg maintain [--apply]` | Apply retention: archive quiet projects, move long-withdrawn findings to the trash, prune. Previews unless `--apply`. |
| `vg config` | Show every setting. |
| `vg config get KEY` | Show one setting. |
| `vg config set KEY VALUE` | Change a setting. |
| `vg config unset KEY` | Return a setting to its default. |
| `vg completion bash\|zsh\|fish` | Print a shell completion script. |
| `vg sync [--dry-run]` | Run maintenance, then commit, merge the upstream and push. Findings and task files changed on both sides keep both sides; other conflicts stop with exit 5. `--dry-run` only reports. See [Git sync](store.md). |
| `vg reindex` | Rebuild the search index. |
| `vg doctor` | Check the store, the index and that no finding or task ID is written twice. |
| `vg mcp` | Run the MCP server on stdio. |
| `vg hook prompt\|session-start\|stop` | Run a host hook (reads JSON on stdin). |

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

An error under `--json` is an object on standard error, and nothing is written to standard output. The `code` is one of `failure`, `usage`, `not_found`, `invalid` or `conflict`, matching the exit status below.

```json
{"ok":false,"error":{"code":"not_found","exit":3,"message":"Project not found: billing."}}
```

Messages name what was wrong, such as the project, the finding or task ID, the setting, or the file, and never print where anything lives on disk. A Git failure reports Git's own reason with any paths replaced by `[path]`. One exception to the rule above: `vg sync` that stops on a conflict prints its full report, including the files involved, to standard output and exits with 5.

Set `NO_COLOR=1` to disable colour. Piped output normally omits colour. `FORCE_COLOR=1` enables it unless a nonempty `NO_COLOR` is set.

Task positions count from 1. Finding types are decision, pattern, pitfall, bug, workaround and context. Use `none` on edit to clear the type. Status filters accept active, superseded, retracted and contradicted. Use `--history` to include withdrawn or replaced findings. Search limits must be positive integers.

For project deletion, an interactive prompt asks for the project name. Emptying a nonempty trash asks for confirmation. Use `--yes` or `-y` for unattended operation when you intend the change. Project export with `--out` replaces the named output file. For import or summary input from a pipe, use a single dash as the filename or text.

| Exit | Meaning |
|---:|---|
| 0 | Success |
| 1 | Operational failure, including a failed doctor check |
| 2 | Usage error or missing confirmation |
| 3 | Requested record or input file not found |
| 4 | Invalid input |
| 5 | Conflict or busy store |

[Finding lifecycle](concepts.md) · [Configuration keys](configuration.md) · [Store transfer](store.md)
