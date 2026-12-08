# Prompt hooks and MCP integration

## One command per agent

`vg install` knows ten agents: [agents](agents.md) has the table of what each one gets, and `vg install --list` prints it. The examples below use the `claude` client.

```sh
vg install claude                  # preview the changes for this project
vg install claude --apply          # write .mcp.json and .claude/settings.json here
vg install claude --scope user --apply   # or ~/.claude.json and ~/.claude/settings.json for every project
vg install claude --capture --apply      # also ask the agent to suggest findings before it stops
```

`vg install` uses the same merge as `vg init` below: it keeps every other setting, adds the server and the two hooks only if they are missing, and backs up each file it changes. Project scope refuses to run in your home directory, where its files would be the user-wide ones. Close the client before installing at user scope, since it rewrites `~/.claude.json` itself. Add `--json` for the report as data.

## Any host

Run initialization **from the project workspace**. The MCP configuration points the host at the `verdigris` executable with the argument `mcp`. The host process needs that executable on its PATH and the same store environment as your terminal.

```sh
vg init --mcp-config .mcp.json --settings settings.json
vg init --mcp-config .mcp.json --settings settings.json --apply
```

Replace `settings.json` with the workspace settings file read by your hook host. Preview first. Existing configuration is merged, symlinks are followed, and changed files receive sibling backups. The default MCP filename is `.mcp.json`. Writing it directly in your home directory requires an explicit path.

| Host event | Command | Input and result |
|---|---|---|
| UserPromptSubmit | `vg hook prompt` | Reads a JSON object with `prompt` and `cwd` and emits relevant snippets in `hookSpecificOutput.additionalContext`. A snippet whose linked files changed since its commit ends with `[may be out of date; linked files changed since abc1234: src/retry.ts]`. |
| SessionStart | `vg hook session-start` | Uses the basename of `cwd` and emits active pinned truths and the most recent ended session summary for a matching project, marking stale truths the same way and counting other stale findings. When the project has no repository yet and `cwd` is the top of a Git work tree, it remembers that repository for linked findings. |
| Stop | `vg hook stop` | Registered only by `vg install claude --capture`. Once per host session, in a folder that matches a project, it replies with `decision: block` and a reason asking the agent to suggest findings with `suggest_findings`. It stays quiet when `stop_hook_active` is set, so it never stops the agent twice in a row. It records nothing itself. |

For a smoke test from any directory:

```sh
printf '%s' '{"cwd":"/work/billing","prompt":"settlement"}' | vg hook prompt
```

The prompt hook removes common words, searches for up to six frequent terms, and ranks snippets by distinct keyword-root overlap and then score. By default, with at least three roots, it requires two matches. Candidates must match the best overlap and clear both the absolute score floor and 65% of the best score in that group. The default result limit is four snippets. The complete context budget is 1,500 characters. When the workspace name is unknown, prompt search can span projects. The session-start hook stays silent. Empty output is a normal result for an unrelated prompt. The reply's `hookEventName` repeats the `hook_event_name` the host sent, so hosts with other event names, such as `BeforeAgent`, get their own name back. The hook matches the prompt's own words only, without the synonym and typo matching that `vg search` uses.

[Agents](agents.md) · [MCP tool arguments](mcp.md) · [Configuration](configuration.md)
