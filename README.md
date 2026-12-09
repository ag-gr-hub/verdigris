# Verdigris

Verdigris keeps project memory in plain Markdown. Record a decision once, then find it from the terminal, bring it into your next coding session, or check whether it still holds after the code changes. The store lives on your machine and can travel with Git.

![Terminal replay showing a card-retry pitfall recorded in one session and recalled by a hook in the next](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/demo.gif)

## Try it

With Node.js 22.13 or newer:

```sh
npm install -g verdigris
```

Or install from source, which also needs Git and a writable npm global prefix on your PATH:

```sh
git clone https://github.com/ag-gr-hub/verdigris.git
cd verdigris
npm install
npm run build
npm link
```

Record a decision and search for it. Both `vg` and `verdigris` run the same CLI.

```sh
vg project add billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg search settlement --project billing
vg web
```

The search returns the decision with its ID and score. Open the loopback URL printed by the last command to browse the store. Press Ctrl+C to stop the viewer. [Getting started](https://ag-gr-hub.github.io/verdigris/getting-started/)

## Work with project memory

- **Find an answer.** Search across findings, project summaries and open tasks. Ranking uses words and local text matching. Older findings can lose weight, while decisions and pinned findings keep theirs. A paraphrase with unrelated vocabulary can miss. [Search](https://ag-gr-hub.github.io/verdigris/search/)
- **Pick up where you left off.** Save a session summary for the next handoff. In a supported client, the session-start hook looks up the project by working folder, and the prompt hook searches for relevant findings when you submit a prompt. MCP tools let the client explicitly search, record findings and manage tasks. [Hooks](https://ag-gr-hub.github.io/verdigris/hooks/) · [MCP tools](https://ag-gr-hub.github.io/verdigris/mcp/)
- **Keep notes trustworthy.** The review queue brings together low-confidence findings, conflicts and proposed session takeaways. Approve or reject suggestions before adding them to project memory. Duplicate detection flags exact and close word matches within a project and shows the existing finding. It can miss rewordings. [Review guide](https://ag-gr-hub.github.io/verdigris/guides/retention-review/)
- **Know when to revisit a decision.** Link a finding to a repository path and commit. Once the local repository is associated with the project, later commits touching that path flag the finding for review. Uncommitted edits do not trigger the flag. [Finding lifecycle and code links](https://ag-gr-hub.github.io/verdigris/concepts/)
- **Bring existing notes.** Import Markdown with `vg import-md`, or use project JSON export and import to move a project between stores. [Import guide](https://ag-gr-hub.github.io/verdigris/guides/import/)

## Browse and review

The local viewer puts findings, review decisions, a task board and a graph of shared terms in one place. Select several findings to act on them together, or press Ctrl+K to search from the command palette. [Viewer guide](https://ag-gr-hub.github.io/verdigris/web/)

![Findings view with three records selected and the bulk action bar visible](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/findings.png)

## Connect a coding agent

Run `vg install --list` for clients and scopes. From the project directory, `vg install codex` previews the configuration and `vg install codex --apply` writes it. Choose a Verdigris project name that matches the working folder for session-start context.

| Client | What it gets |
| --- | --- |
| Claude Code | MCP tools, prompt and session-start hooks, optional end-of-session capture |
| Codex CLI | MCP tools and both hooks after you trust them with `/hooks` |
| Gemini CLI | MCP tools and both hooks |
| Devin CLI / Desktop | MCP tools for both. Prompt and session-start hooks are documented for the CLI. |
| GitHub Copilot in VS Code, Kiro, opencode | MCP tools |
| Cline CLI | MCP tools at user scope |
| Continue | MCP tools in agent mode at project scope |
| Roo Code | MCP tools at project scope |

Claude Code and Codex CLI configuration has been checked with the running clients. The remaining installers are checked against documented configuration formats. Other stdio MCP clients can launch `verdigris mcp` directly. [Agent setup and compatibility](https://ag-gr-hub.github.io/verdigris/agents/)

## Storage, privacy and sync

The default store is `~/.verdigris`. Set `VERDIGRIS_HOME` before the first command to choose another directory. Findings, tasks and project summaries are readable Markdown. Sessions and settings use JSON, and a local SQLite index serves search. The viewer binds to loopback and uses a per-run token. Store files are plaintext. A connected client can read and write memory, and any injected text becomes part of that client's session. From a folder with no matching project, the prompt hook can return findings from across the store. [Store layout](https://ag-gr-hub.github.io/verdigris/store/) · [Security](https://ag-gr-hub.github.io/verdigris/security/)

To track the store with Git, run `vg init` with a configured Git identity. It creates the initial commit and previews the workspace configuration. Run `vg sync` to commit pending changes locally. If you configure a remote, sync also pulls and pushes. Choose a private remote whose readers may see the store and its history. [Sync across machines](https://ag-gr-hub.github.io/verdigris/guides/sync/)

## Why Verdigris?

Verdigris is the green patina that develops on copper. The graph uses that change to show the age of a finding. New findings appear copper and gradually turn green over a year. An old decision can still rank first in search. [Why Verdigris](https://ag-gr-hub.github.io/verdigris/about/)

![Graph replay showing thirteen months of findings weathering from copper to green](https://ag-gr-hub.github.io/verdigris/files/docs/screenshots/patina.gif)
