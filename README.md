<picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg"><img src="assets/brand/wordmark-light.svg" width="260" alt="Verdigris"></picture>

# Project memory in plain Markdown

Record why a project works the way it does. Verdigris keeps decisions, pitfalls, tasks and session notes on your machine. Search from the terminal, connect an MCP client, or browse relationships in the local web viewer.

## Try it

From the checkout, with Git and Node.js 22.13 or newer:

```sh
npm install
npm run build
npm link
vg add-project billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg search settlement --project billing
```

The result includes the finding ID and its project. Writes go to `~/.verdigris` by default. Set `VERDIGRIS_HOME` before the first command to use a different store. Add Git history and preview workspace integration settings with `vg init`.

## Inside the store

- **Findings** preserve a decision or observation with its date and ID. A replacement can point back to the finding it supersedes.
- **Search** ranks text matches across findings, summaries and open tasks. Older short-lived findings carry less weight.
- **Sessions** keep a handoff for the next time you work on the project. Hooks can bring relevant snippets into a prompt.
- **The viewer** lets you edit findings, complete tasks, and explore projects connected by shared terms. Open it with `vg web`.

[Get started](docs/getting-started.md) · [Concepts](docs/concepts.md) · [CLI reference](docs/cli.md) · [MCP tools](docs/mcp.md) · [Hook integration](docs/hooks.md) · [Viewer guide](docs/web.md)

[Store and Git](docs/store.md) · [Configuration](docs/configuration.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md) · [License](LICENSE)
