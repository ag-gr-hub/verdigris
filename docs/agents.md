# Agents and MCP clients

Any agent that runs MCP servers over stdio can use Verdigris. For the agents below, `vg install` writes the configuration for you. Agents with command hooks also get automatic context: relevant findings are added to each prompt, and pinned truths at session start.

```sh
vg install --list                     # every client, its scopes and hooks
vg install gemini                     # preview the changes for this project
vg install gemini --apply             # write them
vg install codex --scope user --apply # or for every project
vg install kiro --rules --apply       # also add a short instructions file
```

## Compatibility

Paths and formats come from each agent's documentation, checked on the date shown. The sources are listed in [docs-input/agent-support.md](../docs-input/agent-support.md). **Codex CLI and Claude Code were also checked against the real programs on 2026-12-07**, in throwaway home folders: Codex recognised both scopes, asked for trust before using the project configuration, listed both hooks as untrusted, passed `VERDIGRIS_HOME` to the server and listed all 36 tools at user scope without credentials; Claude Code recognised both scopes. No other entry has been tested with a running copy of the agent. The tests check the files written against fixtures in the documented formats.

| Agent | MCP tools | Automatic context (hooks) | Install command | Docs checked |
|---|---|---|---|---|
| Claude Code | yes | prompt and session start | `vg install claude` | 2026-12-07, checked against the real program, user and project scope |
| Codex CLI | yes | prompt and session start, after you trust the hooks with `/hooks` | `vg install codex` | 2026-12-07, checked against the real program: both scopes, trust step, 36 tools |
| Gemini CLI | yes | prompt (`BeforeAgent`) and session start | `vg install gemini` | 2026-12-07, not tested with a live client |
| GitHub Copilot in VS Code | yes | no: hooks are in preview and the docs do not show a prompt hook adding context | `vg install copilot` | 2026-12-07, not tested with a live client |
| Devin CLI and Devin Desktop (formerly Windsurf) | yes | prompt and session start (documented for Devin CLI) | `vg install devin` | 2026-12-07, not tested with a live client |
| Cline CLI | yes | no: Cline hooks are SDK plugins | `vg install cline` (user scope) | 2026-12-07, not tested with a live client |
| Continue | yes, in agent mode | no | `vg install continue` (project scope) | 2026-12-07, not tested with a live client |
| Kiro | yes | no: the prompt hook trigger name is not documented | `vg install kiro` | 2026-12-07, not tested with a live client |
| opencode | yes | no: opencode extends through plugins | `vg install opencode` | 2026-12-07, not tested with a live client |
| Roo Code | yes | no | `vg install roo` (project scope) | 2026-12-07, not tested with a live client |
| Cursor | probably, by hand | not verified | none: its docs could not be read | not verified |
| Zed | yes, by hand (`context_servers`) | no hooks documented | none: settings path not verified | 2026-12-07 for the key only |
| Any other MCP client | yes, by hand | no | none | — |

### What each install writes

Paths are relative to the project folder for project scope. The table is generated from the install previews; each client's page shows the complete files.

<!-- generated:agents-table -->
| Client | Project scope | User scope | `--rules` |
|---|---|---|---|
| [`claude`](agents/claude.md) | `.mcp.json`, `.claude/settings.json` | `~/.claude.json`, `~/.claude/settings.json` | `CLAUDE.md` (project), `~/.claude/CLAUDE.md` (user) |
| [`codex`](agents/codex.md) | `.codex/config.toml`, `.codex/hooks.json` | `~/.codex/config.toml`, `~/.codex/hooks.json` | `AGENTS.md` (project), `~/.codex/AGENTS.md` (user) |
| [`gemini`](agents/gemini.md) | `.gemini/settings.json` | `~/.gemini/settings.json` | `GEMINI.md` (project), `~/.gemini/GEMINI.md` (user) |
| [`copilot`](agents/copilot.md) | `.mcp.json` | `~/.copilot/mcp-config.json` | `.github/copilot-instructions.md` (project) |
| [`cline`](agents/cline.md) | — | `~/.cline/data/settings/cline_mcp_settings.json` | `~/Documents/Cline/Rules/verdigris.md` |
| [`continue`](agents/continue.md) | `.continue/mcpServers/verdigris.yaml` | — | `.continue/rules/verdigris.md` |
| [`devin`](agents/devin.md) | `.devin/mcp_config.json`, `.devin/hooks.v1.json` | `~/.config/devin/mcp_config.json`, `~/.config/devin/config.json` | `.devin/rules/verdigris.md` (project) |
| [`kiro`](agents/kiro.md) | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` | `.kiro/steering/verdigris.md` (project), `~/.kiro/steering/verdigris.md` (user) |
| [`opencode`](agents/opencode.md) | `opencode.json` | `~/.config/opencode/opencode.json` | `AGENTS.md` (project), `~/.config/opencode/AGENTS.md` (user) |
| [`roo`](agents/roo.md) | `.roo/mcp.json` | — | none |
<!-- /generated:agents-table -->

`claude` and `copilot` share the project's `.mcp.json`. Whichever is installed second finds the server already there and leaves it as it is.

## Suggestions at the end of a session

Agents can hand over what they learned as **suggestions**: `session_end` takes a list of findings next to the summary, and `suggest_findings` takes them at any time. Suggestions wait in the review queue and stay out of search and the hooks until you approve them; see [concepts](concepts.md#truths-and-review). The `--rules` snippet asks agents to do this.

`vg install claude --capture` also registers a Stop hook. Once per session, when the agent is about to finish in a folder that matches a project, the hook asks it to suggest any findings worth keeping. The agent decides what to suggest; Verdigris makes no network or model calls. Other agents get `--capture` as a no-op with a note, since none documents a stop hook that can ask the agent to continue.

## How install behaves

- **Preview first.** Without `--apply`, `vg install` prints what it would add and writes nothing, including no store: if there is none yet, the preview says it would be created. It shows only the entries it would add, each with its key and the file it goes in, never what the file already holds, so a preview of `~/.claude.json` does not repeat its tokens or other servers' settings. A file that is already set up is reported as such, and the preview ends with "Nothing would change." when none would. Add `--json` for the report as data: each JSON file lists its `changes` as a key, a path and the new value.
- **Merge, never overwrite.** JSON files keep every other key. The server is added only when missing, and hooks are added next to existing ones.
  - Codex's TOML gets one new `[mcp_servers.verdigris]` table appended at the end, with `VERDIGRIS_HOME` forwarded to the server. The rest of the file is not rewritten. The one exception is a `verdigris` table written by an earlier version of the installer, which is upgraded in place once.
  - Instruction files get a block between `<!-- verdigris:start -->` and `<!-- verdigris:end -->`, added once.
  - A rules file that already exists is left as it is.
- **All or nothing.** Every file is planned before any is written. A conflict stops the install with nothing changed. A write that fails part-way puts back every file already written, except a file that another program changed while the install ran: the installer stops, reports it, and leaves that unseen change in place instead of overwriting it. A program that writes in the instant between the installer's last check and its rename can still be overwritten.
  - Conflicts include a different `verdigris` server, JSON with comments, or opencode's older layout.
- **Backups.** Each file that already existed is copied beside itself as `FILE.bak.ID` before it is replaced.
- **Safe in your home folder.** Project scope refuses to run there. Errors name the file and key, never a full path.
- **Idempotent.** Running the same install again reports every file as already configured.

The hooks run `verdigris hook prompt` and `verdigris hook session-start`; see [hooks](hooks.md). They answer in the event name the host sends, so Gemini's `BeforeAgent` gets a `BeforeAgent` reply.

## Instructions snippet

With `--rules`, `vg install` also adds this short text where the agent reads standing instructions. It helps agents without hooks reach for the tools:

<!-- generated:agents-rules -->
```markdown
## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the `verdigris` MCP server. The project name is this folder's name.

- Before starting on a topic, call `search_knowledge` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with `add_finding`.
- Check open work with `get_tasks` and mark it done with `complete_task`.
- At the end of a session, call `session_end` with a short summary and pass `suggestions`: findings from this session worth keeping. They wait for the user's approval.
```
<!-- /generated:agents-rules -->

## Any other MCP client

Add a stdio server that runs `verdigris` with the single argument `mcp`. Most clients take this shape:

```json
{
  "mcpServers": {
    "verdigris": { "command": "verdigris", "args": ["mcp"] }
  }
}
```

Zed uses the key `context_servers` with the same `command` and `args`. Put it in the settings file that `zed: open settings file` opens.

For Cursor, add the same `mcpServers` entry where Cursor's own documentation says. Verdigris could not read Cursor's docs on the date above, so `vg install` does not write it.

The client needs `verdigris` on its `PATH` and the same `VERDIGRIS_HOME` as your terminal, if you set one. The [MCP reference](mcp.md) lists the tools.

If your client runs a command on each prompt and accepts JSON with `hookSpecificOutput.additionalContext`, point it at `verdigris hook prompt`. Do the same with `verdigris hook session-start` for session start. Both read the host's JSON on stdin and use its `cwd` and `prompt` fields.

## Caveats

- **Only Codex CLI and Claude Code were tested live.** The paths and formats for the other clients follow vendor documentation that changes often. GitHub Copilot could not be checked because its launcher lacked VS Code Server on the test machine, and Gemini CLI and opencode were not installed there. Several vendors moved their docs this year. If a client ignores the files, check its current docs and tell us.
- **Trust prompts.** Codex runs a new hook only after you trust it with `/hooks`. Gemini CLI warns before a new project hook runs. Codex reads project configuration only in trusted projects.
- **Copilot's workspace file.** VS Code offers the workspace `.mcp.json` when `chat.mcp.workspaceRootConfig.enabled` is on. The user file `~/.copilot/mcp-config.json` needs no setting.
- **Cline's editor extension.** The extension keeps its own settings file, which the docs do not locate. Add the server from its MCP Servers panel; `vg install cline` writes the CLI's file.
- **Files with comments.** JSON with comments (JSONC) is refused rather than rewritten. Add the entry by hand.
- **The project name.** The hooks pick the project from the name of the working folder. A workspace whose folder name has no matching Verdigris project gets cross-project prompt context and no session-start context.

[Hooks and MCP](hooks.md) · [MCP tools](mcp.md) · [CLI reference](cli.md)
