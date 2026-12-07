# Your first project

Use a recent Node.js 22 release (22.13 or later) and Git. From a local checkout, install dependencies, compile TypeScript and put the two equivalent commands, `vg` and `verdigris`, on your path.

```sh
npm install
npm run build
npm link
```

The store lives in `~/.verdigris`. To try things without touching it, point `VERDIGRIS_HOME` at a scratch folder first:

```sh
export VERDIGRIS_HOME=/tmp/verdigris-trial
```

## Record and search

In the workspace you want to remember, initialize the store and record a decision.

```sh
vg init
vg add-project billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg search settlement --project billing
```

Initialization makes a local Git repository in the store and its first commit using your configured identity. It previews the MCP configuration it would write to the workspace. Add `--apply` when you want to install it. To configure an agent directly, run `vg install --list` and then, for example, `vg install claude --apply`. It writes the MCP server, and the prompt hooks where the agent supports them, into the project. See [agents](agents.md) for the clients supported and [hooks and MCP](hooks.md). Ordinary record commands work before you initialize Git.

Every command prints text for people. Add `--json` for scripts.

## Keep findings honest

Record a finding you are unsure of. `vg add-finding` prints its ID; use it in place of ID below.

```sh
vg add-finding billing "Settlement files may arrive on Sundays" --type context --confidence 0.3
vg review billing
vg review approve billing ID
vg finding pin billing ID
vg finding edit billing ID --text "Settlement files may arrive on Sundays and bank holidays"
vg finding show billing ID
```

A confidence below 0.5 sends a finding to review. Pinned findings are truths that never lose weight with age. When a decision changes, record the new one and run `vg supersede billing OLD_ID NEW_ID`, so the history shows both. [Concepts](concepts.md) explains each state.

## Track work

```sh
vg tasks add billing "Check settlement dates"
vg tasks add billing "Write the reconciliation runbook"
vg tasks list billing
vg tasks move billing ID 1
vg tasks done billing ID
```

Positions count from 1. Removing a finding, task or project moves it to the trash; `vg trash` lists it and `vg trash restore ID` brings it back.

## Open the viewer

```sh
vg web --no-open
```

Open the complete URL printed in the terminal. Press Ctrl+K (Cmd+K on a Mac) for the command palette, which reaches every view, the project settings and a quick search of findings. Leave the terminal running while you use the viewer, then press Ctrl+C. `vg open` starts it and opens your browser. The [viewer guide](web.md) covers each view.

## Look after the store

```sh
vg status
vg stats --json
vg config set retentionDays 60
vg project export billing --out billing.json
vg sync
```

`vg status` gives an overview of the index, Git state, review queue and open work. Settings are kept in `config.json` in the store; see [configuration](configuration.md). An export can be imported into another store with `vg project import billing.json`. Notes you already keep in Markdown can be brought in with `vg import-md billing notes/`, which previews first. `vg sync` commits the store and, once you add a remote, pulls and pushes it.

For tab completion, add `source <(vg completion bash)` to `~/.bashrc`, or use `vg completion zsh` or `vg completion fish`.

[Next: concepts](concepts.md) · [CLI reference](cli.md) · [Agents](agents.md) · [Install hooks and MCP](hooks.md)
