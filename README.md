# Verdigris

Verdigris keeps project findings, tasks and session summaries in a local directory. Use either `verdigris` or `vg`.

## Install

With Node.js 22.5 or newer and Git installed, run these commands from the checkout. Node.js releases before 22.13 need `NODE_OPTIONS=--experimental-sqlite`. To run the test suite, use Node.js 22.13 or newer.

```sh
npm install
npm run build
npm link
```

## Getting started

```sh
vg init
vg add-project billing "Invoice reconciliation"
vg add-finding billing "Run reconciliation after settlement" --type decision
vg findings billing --json
vg search settlement --project billing
vg tasks add billing "Check settlement dates"
vg tasks list billing
vg tasks done billing TASK_ID
vg session start billing
vg session end SESSION_ID "Checked settlement dates"
```

Finding types are `decision`, `pitfall`, `pattern`, `bug`, `workaround` and `context`. Use `vg supersede PROJECT OLD_ID NEW_ID` to replace a finding or `vg retract PROJECT ID REASON` to withdraw it. Record conflicting evidence with `vg contradict PROJECT ID OTHER_ID REASON` or the MCP tool `contradict_finding`.

## Agent integration

Run `vg init` in the workspace where you want the MCP configuration. It creates the store directory, initializes Git there, and makes the first commit with your configured Git identity. It previews the merged `.mcp.json`. Select a different MCP file with `--mcp-config FILE`. Include `--settings FILE` to register prompt and session-start hooks in a host settings file. Add `--apply` to write the previewed configs. In your home directory, writing the MCP configuration requires an explicit `--mcp-config FILE`. Config symlinks are followed. All changed configs and backups are prepared before installation. If a replacement fails, earlier replacements are rolled back. Existing stop hooks can still call `vg hook stop`.

The stdio server starts with `verdigris mcp`. The prompt hook searches once for up to six frequent keywords after removing common words. With three or more distinct keyword roots, a snippet must match at least two. With fewer, one match suffices. Among snippets with the most overlap, up to four are returned if they clear the score floor and reach 65% of the best score in that group. The session-start hook returns the latest summary only for a matching project. Start a new session explicitly with `vg session start`. Hooks associate a working directory with a project by its directory name.

Run `vg sync` to commit pending store changes. With a configured remote it also pulls and pushes. Without one, the commit stays local.

## Store layout

Set `VERDIGRIS_HOME` to override the default `~/.verdigris`. Each project has a `summary.md`, `FINDINGS.md` and `tasks.md`. Findings are dated bullets and tasks are checkboxes. Inline HTML comments carry IDs and lifecycle metadata. Session records live in `.sessions/`. Search automatically refreshes the index when Markdown changes. Use `vg reindex` to force a full rebuild. `vg doctor --json` checks whether the store directory exists, its contents can be listed, and its SQLite index opens and can be queried. Any failed check gives a nonzero exit status.

## Web viewer

Run `vg web` to open the local viewer. Use `--port N` to select a port or `--no-open` to print the URL without launching a browser. Open the complete printed URL, including its fragment, to connect to the store. Press Ctrl+C in the terminal to stop the server.

Browse project totals, search or edit findings, record conflicts and replacements, and manage tasks. Press `/` to search. The graph links findings to projects, shared terms, and related findings. Drag the background to pan, scroll to zoom, and select a node to inspect its details. Use the side panel to open a project or finding. Views refresh when store files change.
