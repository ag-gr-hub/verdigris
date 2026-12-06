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

Run `vg init` in the workspace where you want the MCP configuration. It creates the store directory, initializes Git there, and makes the first commit with your configured Git identity. It previews the merged `.mcp.json`. Select a different MCP file with `--mcp-config FILE`. Include `--settings FILE` to register prompt, session-start and stop hooks in a host settings file. Add `--apply` to write the previewed configs. Each changed existing file gets a sibling backup.

The stdio server starts with `verdigris mcp`. The prompt hook searches once for the most frequent keywords, skips common words, and returns up to four high-scoring snippets. The session-start hook reads the last session summary. Start a new session explicitly with `vg session start`. Hooks associate a working directory with a project by its directory name.

Run `vg sync` to commit pending store changes. With a configured remote it also pulls and pushes. Without one, the commit stays local.

## Store layout

Set `VERDIGRIS_HOME` to override the default `~/.verdigris`. Each project has a `summary.md`, `FINDINGS.md` and `tasks.md`. Findings are dated bullets and tasks are checkboxes. Inline HTML comments carry IDs and lifecycle metadata. Session records live in `.sessions/`. Run `vg reindex` after editing Markdown directly to rebuild the SQLite search index, and `vg doctor --json` to check store access.
