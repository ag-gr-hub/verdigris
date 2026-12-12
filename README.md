<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://ag-gr-hub.github.io/verdigris/files/assets/brand/wordmark-dark.svg"><img src="https://ag-gr-hub.github.io/verdigris/files/assets/brand/wordmark-light.svg" alt="Verdigris" width="260"></picture></h1>

<p align="center"><strong>Project memory for coding agents, kept as plain Markdown on your own machine.</strong><br>
Record a decision once. The next session gets it back, and Git tells you when the code it describes has changed.</p>

<p align="center"><a href="https://github.com/ag-gr-hub/verdigris/actions/workflows/ci.yml"><img src="https://github.com/ag-gr-hub/verdigris/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a> <a href="https://github.com/ag-gr-hub/verdigris/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-17604F" alt="License: MIT"></a> <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%E2%89%A522.13-17604F" alt="Node.js 22.13 or newer"></a></p>

<p align="center"><a href="https://ag-gr-hub.github.io/verdigris/getting-started/">Get started</a> · <a href="https://ag-gr-hub.github.io/verdigris/concepts/">Concepts</a> · <a href="https://ag-gr-hub.github.io/verdigris/cli/">CLI</a> · <a href="https://ag-gr-hub.github.io/verdigris/mcp/">MCP tools</a> · <a href="https://ag-gr-hub.github.io/verdigris/hooks/">Hooks</a> · <a href="https://ag-gr-hub.github.io/verdigris/agents/">Agents</a> · <a href="https://ag-gr-hub.github.io/verdigris/web/">Viewer</a> · <a href="https://ag-gr-hub.github.io/verdigris/troubleshooting/">FAQ</a></p>

![Terminal replay: a pitfall about card retries is recorded in one session, and the hooks bring it back in the next](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/demo.gif)

## Quickstart

You need Node.js 22.13 or newer. Git is needed for sync and for linking findings to code.

```sh
npm install -g verdigris
```

`vg` and `verdigris` are the same command. In a project folder, create a project, record a finding, find it again and connect your agent. This is the output of a real run:

```console
$ cd ~/work/billing
$ vg project add billing "Invoice reconciliation"
Created billing.
$ vg add-finding billing "Card retries on the same day count against the issuer limit" --type pitfall
f98923ede  2026-12-09  pitfall  Card retries on the same day count against the issuer limit
$ vg search "card retry"
f98923ede  billing  1.00  Card retries on the same day count against the issuer limit
$ vg install claude --apply
Claude Code, project scope
Configured: ~/work/billing/.mcp.json
Configured: ~/work/billing/.claude/settings.json
Note: Close the client before installing at user scope, since it rewrites ~/.claude.json itself.
```

Without `--apply`, `vg install` shows the entries it would add and writes nothing. Name the project after the folder: the hooks find the project by the folder name. Then run `vg web` and open the URL it prints to browse the store. [Full walkthrough](https://ag-gr-hub.github.io/verdigris/getting-started/)

## How a finding reaches the next session

![Session 1 records a finding through MCP into the store, Markdown files in Git with a search index. Suggestions and findings whose linked files changed wait in the review queue. In session 2 the session-start and prompt hooks bring the summary and matching findings back.](https://ag-gr-hub.github.io/verdigris/files/docs/diagrams/finding-flow.svg)

## What it does

### Search that forgives typos

Search covers findings, project summaries and open tasks. It is keyword search over a local SQLite index, with stemming, typo and abbreviation matching. It does not use embeddings, so a paraphrase with entirely different words can miss.

```console
$ vg search "crad retries"
f98923ede  billing  1.00  Card retries on the same day count against the issuer limit
```

Decisions and pinned findings keep their rank as they age; other types lose weight over time. [Search](https://ag-gr-hub.github.io/verdigris/search/)

### Hooks and MCP

`vg install` adds an MCP server with 37 tools, and for clients that support command hooks, two hooks. The session-start hook returns the last handoff summary. The prompt hook adds findings that match the prompt.

```console
$ echo '{"cwd":"~/work/billing","prompt":"why do card retries keep failing at the issuer?"}' | vg hook prompt
{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"billing: Card retries on the same day count against the issuer limit"}}
```

The prompt hook stays silent when nothing matches well, and its context is capped at 1,500 characters. [Hooks](https://ag-gr-hub.github.io/verdigris/hooks/) · [MCP tools](https://ag-gr-hub.github.io/verdigris/mcp/)

### A review queue

Agents can suggest findings when a session ends. Suggestions stay out of search and the hooks until you approve them. Low-confidence findings, conflicts and findings whose code changed wait in the same queue.

```console
$ vg session end s36be80f4 "Retries now wait for the next business day." --suggest "The bank feed posts settlements a day late on public holidays."
Closed s36be80f4.
Suggested 1 finding for review (vg review):
  f50eacb9f  2026-12-09  untyped, suggested  The bank feed posts settlements a day late on public holidays.
$ vg review approve billing f50eacb9f
f50eacb9f  2026-12-09  untyped  The bank feed posts settlements a day late on public holidays.
```

[Retention and review](https://ag-gr-hub.github.io/verdigris/guides/retention-review/)

### Duplicates are caught

A finding that is already there, or one that reads the same, is refused with the ID of the existing one.

```console
$ vg add-finding billing "Card retries the same day count against the issuer limit"
verdigris: billing has a finding that reads the same:
  f98923ede  Card retries on the same day count against the issuer limit
Add it anyway with --force, or record it as the replacement with --supersedes f98923ede.
```

It matches on the same content words, allowing small spelling slips, and keeps apart findings that differ in a number, a negation or an opposite. Rewordings with other words get through. [Concepts](https://ag-gr-hub.github.io/verdigris/concepts/)

### Findings linked to code

Link a finding to files and a commit. When a later commit changes or deletes one of those files, the finding goes to the review queue, and the hooks mark it as possibly out of date.

```console
$ vg project repo billing .
billing's linked findings are checked against the repository billing.
$ vg add-finding billing "Webhook handlers must be idempotent" --type pattern --path src/webhooks.ts --commit HEAD
f7e6cae8e  2026-12-09  pattern  Webhook handlers must be idempotent
  files: src/webhooks.ts at 963b18d
$ echo "// retry" >> src/webhooks.ts && git commit -qam "Retry webhooks"
$ vg review
f7e6cae8e  2026-12-09  pattern  Webhook handlers must be idempotent
  stale
  linked files changed since 963b18d: src/webhooks.ts. Approve to mark it checked at the current commit.
```

Only committed changes count; edits in the working tree do not. [Concepts](https://ag-gr-hub.github.io/verdigris/concepts/)

### Tasks and sessions

Each project has an ordered task list, and each session ends with a summary for the next one.

```console
$ vg tasks add billing "Move the retry schedule to the next business day"
Added t7a85627e.
$ vg tasks list billing
  1. [ ] Move the retry schedule to the next business day  t7a85627e
$ vg session start billing
Started s36be80f4.
```

In the viewer, tasks are a board you can drag to reorder:

![Task board for billing with two open tasks and one done](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/tasks.png)

[Working with an agent](https://ag-gr-hub.github.io/verdigris/guides/agents-daily/)

### Import and export

`vg import-md` reads findings and tasks from Markdown notes and previews them before writing. Findings files from other memory tools are recognised, and their withdrawn entries are left out.

```console
$ vg import-md billing ~/notes/payments.md
payments.md: 1 finding, 1 task

  2026-12-09 [pitfall] Refunds of discounted lines lose a cent unless rounded per line
  [ ] Ask finance about the holiday calendar

Would import 1 finding and 1 task into billing. Run again with --apply to write them.
```

`vg project export billing --out billing.json` and `vg project import billing.json` move a project between stores. [Importing notes](https://ag-gr-hub.github.io/verdigris/guides/import/)

### Sync with Git

The store is a Git repository. `vg init` sets it up, and `vg sync` commits, then pulls and pushes when a remote is configured. When `FINDINGS.md` or `tasks.md` changed on both sides, both sides' lines are kept.

```console
$ vg sync
Committed store changes.
Pulled from upstream.
Pushed store changes.
```

[Sync and teams](https://ag-gr-hub.github.io/verdigris/guides/sync/)

## The viewer

`vg web` starts a local viewer on the loopback address. It has projects, findings with bulk actions, the review queue, a task board, a graph of shared terms and a command palette (Ctrl+K).

![Findings view: three findings selected with the bulk action bar, one marked files changed, two in conflict and suggestions waiting](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/findings.png)

The review queue shows why each finding is waiting, with Approve and Reject:

![Review queue with two suggestions from a session, a low-confidence finding, a suggested pitfall and a conflict, each with Approve and Reject](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/review.png)

The graph links projects through the terms their findings share, and colours each finding by age:

![Graph of five projects, their findings and the terms they share, with the age and type legends](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/graph.png)

[The web viewer](https://ag-gr-hub.github.io/verdigris/web/)

## Commands

| Command | What it does |
| --- | --- |
| `vg add-finding PROJECT TEXT [--type T]` | Record a finding; `--path` and `--commit` link it to code |
| `vg search QUERY [--project P]` | Search findings, summaries and open tasks |
| `vg findings PROJECT` | List a project's findings |
| `vg review` / `vg review approve PROJECT ID` | See and settle what waits for review |
| `vg suggest PROJECT TEXT` | Suggest a finding for review |
| `vg supersede`, `vg retract`, `vg contradict` | Replace, withdraw or dispute a finding |
| `vg tasks add\|list\|done PROJECT …` | Keep a project's task list |
| `vg session start\|end` | Hand a session's summary to the next one |
| `vg project add\|show\|repo\|export\|import …` | Manage projects |
| `vg import-md PROJECT PATH…` | Import Markdown notes, previewed first |
| `vg install CLIENT [--apply]` | Connect an agent; `--list` names the clients |
| `vg web`, `vg tui` | Browse in the browser or the terminal |
| `vg init`, `vg sync` | Put the store in Git and sync it |
| `vg status`, `vg doctor` | Check the store and its index |

Every command takes `--json`. [CLI reference](https://ag-gr-hub.github.io/verdigris/cli/)

## Agent support

| Client | What it gets |
| --- | --- |
| Claude Code | MCP tools, prompt and session-start hooks, optional end-of-session capture |
| Codex CLI | MCP tools and both hooks after you trust them with `/hooks` |
| Gemini CLI | MCP tools and both hooks |
| Devin CLI and Devin Desktop | MCP tools for both. Prompt and session-start hooks are documented for the CLI. |
| GitHub Copilot in VS Code, Kiro, opencode | MCP tools |
| Cline CLI | MCP tools at user scope |
| Continue | MCP tools in agent mode at project scope |
| Roo Code | MCP tools at project scope |

Claude Code and Codex CLI configuration has been checked with the running clients. The other installers follow each client's documented configuration format. Any other stdio MCP client can run `verdigris mcp`. [Agents and compatibility](https://ag-gr-hub.github.io/verdigris/agents/)

## Storage, privacy and limits

- **Plain files.** The store is `~/.verdigris`, or `VERDIGRIS_HOME` if set. Findings, tasks and summaries are Markdown, sessions and settings are JSON, and the SQLite index can be rebuilt from the files at any time. [Store layout](https://ag-gr-hub.github.io/verdigris/store/)
- **Local by default.** Nothing leaves your machine unless you add a Git remote. Files are plaintext and readable by your account; a remote's readers see the store and its history.
- **Agents read and write.** A connected client can read and change memory, and injected text becomes part of its session. From a folder with no matching project, the prompt hook can return findings from any project.
- **The viewer is local.** It listens on the loopback address with a random token per run, and loads nothing from the network. [Security model](https://ag-gr-hub.github.io/verdigris/security/)
- **Limits.** Texts are capped at 8,000 characters, a finding links at most 20 paths, and suggestions come at most 20 at a time. Search is keyword-based, not semantic.

## Why “Verdigris”?

Verdigris is the green patina copper takes on as it weathers. The graph uses it for the age of a finding: new findings appear copper and turn green as the store's history goes on. Age changes the colour, not the truth: an old decision can still rank first. [Why “Verdigris”](https://ag-gr-hub.github.io/verdigris/about/)

![Graph replay of thirteen months of findings weathering from copper to green](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/patina.gif)

## Documentation

- [Get started](https://ag-gr-hub.github.io/verdigris/getting-started/) and [concepts](https://ag-gr-hub.github.io/verdigris/concepts/)
- Guides: [working with an agent](https://ag-gr-hub.github.io/verdigris/guides/agents-daily/), [sync and teams](https://ag-gr-hub.github.io/verdigris/guides/sync/), [importing notes](https://ag-gr-hub.github.io/verdigris/guides/import/), [retention and review](https://ag-gr-hub.github.io/verdigris/guides/retention-review/), [backup](https://ag-gr-hub.github.io/verdigris/guides/backup/), [upgrading](https://ag-gr-hub.github.io/verdigris/guides/upgrading/)
- Reference: [CLI](https://ag-gr-hub.github.io/verdigris/cli/), [MCP tools](https://ag-gr-hub.github.io/verdigris/mcp/), [hooks](https://ag-gr-hub.github.io/verdigris/hooks/), [configuration](https://ag-gr-hub.github.io/verdigris/configuration/), [file formats](https://ag-gr-hub.github.io/verdigris/formats/), [web API](https://ag-gr-hub.github.io/verdigris/web-api/)
- [Troubleshooting and FAQ](https://ag-gr-hub.github.io/verdigris/troubleshooting/), [changelog](https://ag-gr-hub.github.io/verdigris/changelog/), [contributing](https://ag-gr-hub.github.io/verdigris/contributing/)

MIT licensed.
