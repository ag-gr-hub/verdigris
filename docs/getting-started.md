# Get started

This page takes you from nothing to an agent that remembers: install, a first project, a first finding, search, the viewer, and connecting an agent. Every block on this page is run against a fresh store whenever the docs are tested.

## Install

You need Node.js 22.13 or newer and Git. From a checkout of the repository, install the dependencies, build, and put the two equivalent commands, `vg` and `verdigris`, on your path:

```sh
git clone https://github.com/ag-gr-hub/verdigris.git
cd verdigris
npm install
npm run build
npm link
vg --version
```

The store lives in `~/.verdigris`.

> [!TIP]
> To try things without touching your store, point `VERDIGRIS_HOME` at a scratch folder first. Every command in that shell then uses it: `export VERDIGRIS_HOME=/tmp/verdigris-trial`.

## Your first project

A project is a folder of notes about one piece of work. Name it after the folder you work in: the hooks match projects to working folders by name.

```sh runnable expect="Created billing"
vg init
vg project add billing "Invoice reconciliation. Settlement files arrive from the bank each night."
vg projects
```

`vg init` makes the store a Git repository with a first commit, using your Git identity, and previews the agent configuration it could write. Recording works without it, but sync needs it.

## Your first finding

A finding is one thing worth remembering, with a type: `decision`, `pitfall`, `pattern`, `bug`, `workaround` or `context`.

```sh runnable expect="decision"
vg project add billing
vg add-finding billing "Reconcile invoices after settlement, never before" --type decision
vg add-finding billing "Card retries count against the issuer's daily limit" --type pitfall
vg findings billing
```

Each finding is a line in `billing/FINDINGS.md` in the store, which you can read and edit by hand. [Store file formats](formats.md) has the exact grammar.

## Search

```sh runnable expect="Reconcile invoices after settlement"
vg project add billing
vg add-finding billing "Reconcile invoices after settlement, never before" --type decision
vg search "when do we reconcile" --project billing
vg search recon --project billing
```

Search matches word forms, abbreviations the store spells out, common synonyms and small typos, and ranks recent and important findings first. [Search internals](search.md) explains how.

## Keep findings honest

Findings change. Record new ones rather than editing history away:

```sh runnable expect="superseded"
vg project add billing
old=$(vg add-finding billing "Reconcile invoices after settlement" --type decision --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
new=$(vg add-finding billing "Reconcile invoices nightly at 03:00 UTC" --type decision --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
vg supersede billing "$old" "$new"
vg finding show billing "$old"
```

Every command prints text for people; add `--json` for scripts, as above. A finding recorded with a confidence below 0.5 goes to the review queue, and a pinned finding never loses weight with age. [Concepts](concepts.md) explains each state, and [retention and review](guides/retention-review.md) the routine.

## Track work

```sh runnable expect="Write the reconciliation runbook"
vg project add billing
vg tasks add billing "Check settlement dates"
vg tasks add billing "Write the reconciliation runbook"
vg tasks list billing
```

`vg tasks done billing ID` completes a task and `vg tasks move billing ID 1` reorders it. Removing a finding, task or project moves it to the trash; `vg trash` lists it and `vg trash restore ID` brings it back.

## Open the viewer

```sh
vg web
```

`vg web` starts the viewer on a free local port and opens it in your browser; `--no-open` only prints the address. Open the complete printed URL: it carries the access token. Press Ctrl+K, or Cmd+K on a Mac, for the command palette. Leave the terminal running while you use the viewer, then press Ctrl+C. The [viewer guide](web.md) covers each view.

## Connect an agent

`vg install` configures a coding agent to use the store: the MCP server, so the agent can search and record, and on agents that support them, hooks that add relevant findings to each prompt.

```sh runnable expect="claude"
vg install --list
vg install claude
```

Without `--apply` it only shows the files it would write. Run it from the project folder, check the preview, then apply it:

```sh
cd ~/work/billing
vg install claude --rules --apply
```

`--rules` also adds a short instruction telling the agent when to use the tools. The [agents page](agents.md) lists the ten supported agents and what each gets, and [working with an agent](guides/agents-daily.md) shows the day-to-day loop.

## Next

- [Concepts](concepts.md): types, age, the finding lifecycle, truths and review.
- [Sync across machines](guides/sync.md): a Git remote for the store.
- [Import notes you already keep](guides/import.md).
- [CLI reference](cli.md) and [MCP tools](mcp.md).

For tab completion, set up your shell once:

```sh tab="bash" title="Shell completion"
# ~/.bashrc
source <(vg completion bash)
```
```sh tab="zsh"
# ~/.zshrc
source <(vg completion zsh)
```
```sh tab="fish"
vg completion fish > ~/.config/fish/completions/vg.fish
```
