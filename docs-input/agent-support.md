# Agent support: what the docs say

Checked 2026-12-07 against each agent's own documentation. "Verified" means a page on the agent's documentation site stated it. Paths in `vg install` come only from verified rows. Nothing here was tried with a live client.

Some vendor docs have moved. Where an official URL redirected, the redirect is noted. Redirects to another company's domain were not followed.

## Claude Code

Sources: https://code.claude.com/docs/en/mcp, https://code.claude.com/docs/en/hooks

- Verified:
  - Project MCP file is `.mcp.json` with `mcpServers`. User scope is `~/.claude.json`.
  - A command entry without `type` is read as stdio (`command`, `args`, `env`).
  - Hooks live in `.claude/settings.json` and `~/.claude/settings.json`, under `hooks.EVENT[]` → `{matcher?, hooks: [{type: "command", command}]}`.
  - `UserPromptSubmit` and `SessionStart` add context from plain stdout or from `hookSpecificOutput.additionalContext` (with `hookEventName`).
  - Instructions file: `CLAUDE.md`.
- Not verified: no user-scope `CLAUDE.md` path was read.
- Caveat: the user-scope MCP path and the hook JSON examples came from the parts of the pages that were summarized, not quoted.

## Codex CLI

Sources: https://developers.openai.com/codex/mcp, /codex/config-reference, /codex/hooks and /codex/guides/agents-md. Each returned a 308 redirect to the same slug on learn.chatgpt.com (`/docs/extend/mcp`, `/docs/config-file/config-reference`, `/docs/hooks`, `/docs/agent-configuration/agents-md`), which was read.

- Verified:
  - MCP lives in `~/.codex/config.toml` (or `$CODEX_HOME`). A project `.codex/config.toml` is loaded only in trusted projects.
  - A server is a `[mcp_servers.NAME]` table with `command`, `args`, `env` and others.
  - Hooks:
    - Files: `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`) and `.codex/hooks.json` in trusted project layers, or inline `[hooks]` in `config.toml`.
    - Shape: `{"hooks": {EVENT: [{matcher?, hooks: [{type: "command", command}]}]}}`.
    - `SessionStart` and `UserPromptSubmit` add context from plain stdout or `hookSpecificOutput.additionalContext`.
    - Stdin carries `cwd`, `prompt` and `hook_event_name`.
    - A new or changed hook runs only after the user trusts it with `/hooks`.
  - Instructions: `AGENTS.md` from the project root down to the current folder, plus `~/.codex/AGENTS.md`.
- Not verified: whether `hookEventName` is required. Every example includes it, and Verdigris sends it.

## Gemini CLI

Sources: https://geminicli.com/docs/tools/mcp-server/, https://geminicli.com/docs/hooks/, https://geminicli.com/docs/hooks/reference/, https://geminicli.com/docs/cli/gemini-md/

- Verified:
  - `mcpServers` in `.gemini/settings.json` (project) or `~/.gemini/settings.json` (user), with `command`, `args`, `env`, `cwd`, `timeout` and `trust`.
  - Hooks:
    - Location: the same settings files, `hooks.EVENT[]` → `{matcher?, hooks: [{type: "command", command, name?}]}`.
    - Events: `BeforeAgent` (stdin has `prompt`) and `SessionStart`. Both add context through `hookSpecificOutput.additionalContext`.
    - Stdout must be JSON only.
    - Project hooks are fingerprinted, and the user is warned before a new one runs.
  - Context file: `GEMINI.md` in the workspace and its parents, and `~/.gemini/GEMINI.md`.
- Not verified: whether `hookEventName` is read. The reference never mentions it. Verdigris now echoes the host's `hook_event_name` (`BeforeAgent`).

## GitHub Copilot in VS Code

Sources: https://code.visualstudio.com/docs/copilot/reference/mcp-configuration, https://code.visualstudio.com/docs/copilot/customization/mcp-servers, https://code.visualstudio.com/docs/copilot/customization/hooks, https://code.visualstudio.com/docs/copilot/customization/custom-instructions

- Verified:
  - New configurations use `mcpServers` in a workspace `.mcp.json` (offered when `chat.mcp.workspaceRootConfig.enabled` is on) or in `~/.copilot/mcp-config.json` (`$COPILOT_HOME`).
  - The documented stdio entry is `{"type": "stdio", "command", "args", "tools": ["*"]}`.
  - `.vscode/mcp.json` with `servers` belongs to the deprecated Local harness.
  - Hooks are in preview:
    - Files: `.github/hooks/*.json` and `~/.copilot/hooks/`.
    - Events, in camelCase: `sessionStart`, `userPromptSubmitted` and others.
  - Instructions: `.github/copilot-instructions.md` or `AGENTS.md`.
- Not verified:
  - The output field through which `sessionStart` adds context, and whether `userPromptSubmitted` can add context at all. The summary read says it can only block.
  - Because of that, `vg install copilot` installs MCP only.

## Cline

Sources: https://docs.cline.bot/mcp/configuring-mcp-servers, https://docs.cline.bot/features/cline-rules, https://docs.cline.bot/features/hooks (a stub pointing to https://docs.cline.bot/sdk/plugins.md)

- Verified:
  - The CLI reads `~/.cline/data/settings/cline_mcp_settings.json` (`CLINE_MCP_SETTINGS_PATH` overrides it), under `mcpServers` with `command`, `args`, `env`, `disabled` and `autoApprove`.
  - Rules are Markdown files in `.clinerules/` or `.cline/rules/`. A file without frontmatter is always active. `AGENTS.md` is also read.
  - Hooks are TypeScript SDK plugins (`beforeRun` can `appendContext`), not shell commands.
- Not verified: the editor extension's settings file path (the docs only say to open it from the MCP Servers panel), and any project-level MCP file.

## Continue

Sources: https://docs.continue.dev/customize/deep-dives/mcp, https://docs.continue.dev/customize/deep-dives/rules

- Verified:
  - MCP blocks go in `.continue/mcpServers/*.yaml` in the workspace, with `name`, `version`, `schema: v1` and an `mcpServers` list of `{name, command, args}`.
  - MCP is used in agent mode only.
  - Rules are `.continue/rules/*.md` with frontmatter `name`, `globs`, `description` and `alwaysApply`.
- Not verified:
  - The global config path.
  - Any hooks. None are mentioned, and `/customize/deep-dives/hooks` returned 404.

## Windsurf, now Devin Desktop, and Devin CLI

Sources:
- https://docs.windsurf.com/windsurf/cascade/mcp, /hooks and /memories. Each returned a 307 redirect to the "Devin Local Customizations" page at https://docs.devin.ai/desktop/cascade/mcp.
- https://docs.devin.ai/cli/extensibility/mcp/configuration.md
- https://docs.devin.ai/cli/extensibility/hooks/overview.md
- https://docs.devin.ai/cli/extensibility/rules.md

- Verified:
  - MCP:
    - Files: `.devin/mcp_config.json` (project), `.devin/mcp_config.local.json` (local override) and `~/.config/devin/mcp_config.json` (user).
    - Format: `mcpServers` with `command`, `args` and `env`.
  - Hooks:
    - Files: `.devin/hooks.v1.json`, where the whole file is the hooks object, or a `hooks` key in `.devin/config.json` or `~/.config/devin/config.json`.
    - Events: `UserPromptSubmit` and `SessionStart` add context through `hookSpecificOutput.additionalContext` (Devin CLI page).
  - Rules: `.devin/rules/*.md` with `trigger: always_on`. `.windsurf/rules/*.md` is read as a legacy location.
- Not verified:
  - `~/.codeium/windsurf/mcp_config.json`. The current docs do not mention it, so `vg install` has no `windsurf` client.
  - Whether Devin Desktop hooks can add context. Its page documents the same hooks file but not the output.

## Kiro

Sources: https://kiro.dev/docs/mcp/configuration/, https://kiro.dev/docs/steering/, https://kiro.dev/docs/hooks/, https://kiro.dev/docs/hooks/types/

- Verified:
  - MCP: `.kiro/settings/mcp.json` (workspace) and `~/.kiro/settings/mcp.json` (user), under `mcpServers` with `command`, `args`, `env`, `disabled`, `autoApprove` and `disabledTools`.
  - Steering: `.kiro/steering/*.md` and `~/.kiro/steering/`, with frontmatter `inclusion: always`.
  - Hooks:
    - Files: `.kiro/hooks/<id>.json`.
    - A "Prompt Submit" trigger exists, and the prompt is passed in `USER_PROMPT`.
    - `SessionStart` stdout is added to context.
- Not verified:
  - The exact `trigger` string for prompt submit.
  - Whether prompt-submit stdout reaches the context.

  So `vg install kiro` installs MCP only.

## opencode

Sources: https://opencode.ai/docs/mcp-servers/, https://opencode.ai/docs/config/, https://opencode.ai/docs/rules/, https://opencode.ai/docs/plugins/

- Verified:
  - Servers live under `mcp.servers.NAME` (V2; names no longer sit directly under `mcp`), as `{"type": "local", "command": [executable, ...args]}`.
  - Files: `opencode.json` or `opencode.jsonc` in the project, and `~/.config/opencode/opencode.json` globally.
  - Rules: `AGENTS.md` from the workspace up to home, and `~/.config/opencode/AGENTS.md`.
  - Extension is through plugins, not command hooks.
- Not verified: plugin event names. https://opencode.ai/build/plugins returned 404.
- Caveat: `vg install` writes `opencode.json` only. A config with comments is refused, because JSONC is not rewritten.

## Roo Code

Source: https://docs.roocode.com/features/mcp/using-mcp-in-roo, which returned a 301 redirect to https://roocodeinc.github.io/Roo-Code/features/mcp/using-mcp-in-roo.

- Verified: the project file is `.roo/mcp.json` under `mcpServers` (`command`, `args`, `env`, `alwaysAllow`, `disabled`). The project entry wins over the global one.
- Not verified:
  - The global `mcp_settings.json` path, which is reached only through the editor.
  - Hooks.
  - The rules folder.

## Checked but not installable

- **Cursor.** Every page tried (https://cursor.com/docs/context/mcp, /docs/mcp.md, /docs/agent/hooks, /docs/hooks.md, /docs/context/rules, /docs/rules.md and /help/customization/mcp.md) returned a 308 redirect to docs.grok.com. That is another domain, and it was not followed. A search summary describes `.cursor/mcp.json` and `~/.cursor/mcp.json` with `mcpServers`, but no Cursor page was read, so Cursor is not in `vg install`.
- **Zed.**
  - https://zed.dev/docs/ai/mcp verifies `context_servers` with `{command, args, env}`.
  - The settings file paths were not found on https://zed.dev/docs/configuring-zed.
  - https://zed.dev/docs/ai/rules returned 404.
  - Zed settings may contain comments.
  - Manual instructions only.
- **Amazon Q Developer.**
  - https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/mcp-ide.html names `~/.aws/amazonq/default.json` and `.amazonq/default.json`, plus the legacy `mcp.json` files, but does not show the JSON format.
  - The command-line page rendered empty.
  - Not installable.
- **Goose.** https://block.github.io/goose/docs/getting-started/using-extensions and /docs/guides/config-files both returned 404. Not checked.
