<picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg"><img src="assets/brand/wordmark-light.svg" width="260" alt="Verdigris"></picture>

# Project memory in plain Markdown

Record why a project works the way it does. Verdigris keeps decisions, pitfalls, tasks and session notes on your machine as Markdown files in a Git repository. Search them from the terminal, connect an MCP client so coding agents can read and write them, or browse and edit them in a local web viewer.

**[Documentation](https://ag-gr-hub.github.io/verdigris/)** · [Get started](docs/getting-started.md) · [CLI](docs/cli.md) · [MCP tools](docs/mcp.md) · [Agents](docs/agents.md)

![Projects view of the web viewer with five sample projects](docs/screenshots/projects.png)

![A terminal: one session records a pitfall about card retries and closes with a summary; in a later session the session-start hook returns that summary and the prompt hook returns the pitfall](docs/screenshots/demo.gif)

*A scripted replay, not a screen recording. [`docs/brand/record-demo.mjs`](docs/brand/record-demo.mjs) runs these commands against a throwaway store and types out exactly what they printed. In the later session, the hooks bring back the summary and the finding from the first one.*

## Why "Verdigris"

Verdigris is the green patina that forms as copper ages. Project memory ages the same way: a new finding is drawn in copper, an old one in green, and the colour tells you how long it has been there. Decisions and pinned truths do not fade in search, and nothing is overwritten when it goes out of date. [Read more](docs/about.md).

![The graph replaying thirteen months of a sample store: findings appear in copper and turn green as they age](docs/screenshots/patina.gif)

*The graph's replay: each finding starts copper and weathers to green over a year.*

## Try it

From the checkout, with Git and Node.js 22.13 or newer:

```sh
npm install
npm run build
npm link
vg project add billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg search settlement --project billing
vg web
```

Writes go to `~/.verdigris` by default. Set `VERDIGRIS_HOME` before the first command to use a different store. `vg init` adds Git history and previews the MCP and hook configuration for a workspace. `vg install CLIENT` configures ten coding agents directly; see [agents](docs/agents.md) for which are supported and how far. [Get started](docs/getting-started.md) walks through the rest.

## What it does

- **Findings** keep a decision, pattern, pitfall, bug, workaround or piece of context with its date and a stable ID. Edit, supersede, retract, contradict or reinstate them, and follow the history of a finding in both directions.
- **Review** collects findings recorded with low confidence and findings in conflict until someone approves or rejects them. **Pinned** findings are truths that never lose weight with age.
- **Search** ranks matches across findings, summaries and open tasks, weighting short-lived kinds of finding less as they age. It also matches abbreviations the store spells out, common synonyms and typos, all locally.
- **Tasks** can be added, edited, reordered, completed, reopened and removed. **Sessions** keep a handoff summary for the next time you or an agent pick up the project, and hooks bring relevant findings into prompts.
- **Projects** can be renamed, archived, exported as JSON and imported into another store, and notes kept in Markdown files can be imported with `vg import-md`. Removed findings, tasks and projects go to a trash you can restore from.
- **Settings** for retention, the review threshold and the prompt hook live in `config.json` and can be changed with `vg config` or in the viewer.

Every change to the store can be made from the CLI. MCP clients get the same set apart from a few store-wide actions, listed in the [MCP reference](docs/mcp.md#errors-and-limits). The viewer covers everything except starting and ending sessions, sync, reindex and doctor. `vg tui` browses and searches findings in the terminal. The CLI prints JSON with `--json`, uses [documented exit codes](docs/cli.md#scripting) and completes in bash, zsh and fish.

## The viewer

`vg web` serves a viewer on a loopback port with a per-run token. It has views for projects, findings, review, a task board, a graph of shared terms and store settings, plus a command palette on Ctrl+K. It works with the keyboard, follows the system light or dark theme, and prints cleanly. See the [viewer guide](docs/web.md).

![Findings with three rows selected and the bulk action bar](docs/screenshots/findings.png)

![Graph of projects, findings and shared terms, coloured by age](docs/screenshots/graph.png)

![Command palette searching findings for "settle"](docs/screenshots/palette.png)

## Development

```sh
npm run typecheck
npm test
```

`npm test` runs 210 tests: core store, search relevance, retention, Markdown import, sync between two clones, CLI, agent install, terminal dashboard, MCP, hooks, web API, error messages, packaging, static checks of the viewer, and the documentation: its generated reference, runnable samples and links. One of them drives the viewer in Chromium through 11 more checks, and is skipped unless Playwright is installed or `PLAYWRIGHT_MODULE_DIR` points at a `node_modules` folder that has it. With Playwright, the run reports 221 passing. See [contributing](CONTRIBUTING.md).

## Documentation

The documentation is published at **[ag-gr-hub.github.io/verdigris](https://ag-gr-hub.github.io/verdigris/)**, built from the Markdown in this repository with `node scripts/build-site.mjs`.

[Get started](docs/getting-started.md) · [Concepts](docs/concepts.md) · [CLI reference](docs/cli.md) · [MCP tools](docs/mcp.md) · [Agents](docs/agents.md) · [Hook integration](docs/hooks.md) · [Viewer guide](docs/web.md)

Guides: [Working with an agent](docs/guides/agents-daily.md) · [Sync and teams](docs/guides/sync.md) · [Importing notes](docs/guides/import.md) · [Retention and review](docs/guides/retention-review.md) · [Backup](docs/guides/backup.md) · [Upgrading](docs/guides/upgrading.md)

Reference: [File formats](docs/formats.md) · [Web API](docs/web-api.md) · [Search internals](docs/search.md)

[Store and Git](docs/store.md) · [Configuration](docs/configuration.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Architecture](docs/architecture.md) · [Why Verdigris](docs/about.md) · [Brand](docs/brand.md) · [Contributing](CONTRIBUTING.md) · [Releasing](RELEASING.md) · [Security policy](SECURITY.md) · [Changes](CHANGELOG.md) · [License](LICENSE)
