# Changelog

## Unreleased

### Added

- Pushing a tag `vX.Y.Z` publishes that version to npm through the Publish workflow, with npm trusted publishing and provenance, after checking the tag, the changelog, that the commit is on `main`, that CI passed on `main` for that commit on every platform, and that the version is new, and running the full tests. A token is used only if the `NPM_TOKEN` secret is set. An optional `npm` environment gates it on approval. The GitHub release is created from the changelog. `scripts/check-release.mjs` runs the same checks locally. See `RELEASING.md`.

## 0.1.1 - 2026-12-11

### Changed

- The viewer's graph is redrawn. Projects are hubs sized by their findings, with a ring split by finding type, a core in the average age with the count, and marks for pinned findings and findings waiting in review. Related projects sit closer and the layout fills wide and tall screens. Shared terms join their projects through faint curves at rest that light up, curved, for whatever is in focus. Project labels never overlap, keep one place, and shorten long names in the middle.
- Age colour is scaled to the store's own span, from its first finding to today (at least three weeks), and changes continuously instead of in five steps. The legend gives the dates.
- The time slider eases: findings fade and grow in, colours drift, and arrivals during playback pulse. Keyboard and screen reader behaviour and the end state are unchanged; with reduced motion the replay steps as before.

### Added

- **Ambient motion** in the Store view, on by default: a slight drift, breathing hub glows, light along focused links and a copper shimmer on the newest findings. It pauses when the tab is hidden or the graph is off screen, slows and then stops without input, and is off with reduced motion or `?still` in the viewer's address.

### Fixed

- `docs/brand/record-patina.mjs` pauses the page clock, so the GIF is the same on every run.

## 0.1.0 - 2026-12-09

### Changed

- The MCP server uses zod 4 (4.6.7 or newer) and needs `@modelcontextprotocol/sdk` 1.32.2 or newer. zod 3 has a known memory exhaustion problem when validating large arrays, with no fix in the 3.x line. Tools accept the same arguments. Their input schemas now write each string's limits in place instead of pointing to another field with `$ref`, and no longer claim `additionalProperties: false`: unknown arguments were and still are ignored. Validation errors use zod 4's wording, such as "Too big: expected string to have <=8000 characters at text".
- The web API refuses more than 20 paths on a finding or 20 suggestions in one request before reading them, with a 400 that names the limit.

- The review view's note names every reason a finding waits: suggested, low confidence, linked files changed or in conflict.
- The docs site shows images from the readme's header from its own copies, follows the site theme for the wordmark, and leaves out badges from other sites, which its content policy would block.
- The viewer takes every colour from the brand tokens: it loads `tokens.css` and mixes the extra shades it needs from tokens with `color-mix()`. Finding types use verdigris, amber, azurite, red, brass and pewter in place of indigo and purple, each reaching 3:1 on its background in both themes. The graph rereads its colours when the theme or the contrast setting changes.
- `npm test` runs the brand audit, which now also covers the viewer's page and scripts.
- Error messages are more specific without showing paths. Git failures give Git's reason, file system errors name the file and the operation, and the viewer's API names the field and the value it refused. Import errors say which field of which finding or task is wrong.
- The store's code is split into modules by topic, with the search index in its own class. Nothing changes for callers.
- `vg sync` fetches and merges instead of rebasing. It reports whether the store was ahead, behind or diverged. When `FINDINGS.md` or `tasks.md` changed on both sides it keeps both sides' lines and names any finding kept in two versions. Other conflicts undo the merge, skip the push and exit with code 5. `vg sync --dry-run` reports divergence without merging.
- `vg doctor` also checks that no finding or task ID is written twice.
- Node.js 22.13 or newer is now required, matching the SQLite support the store relies on.
- The package ships only the build, readme, licence and changelog, and builds itself before packing.
- Trash rows and long setting names wrap on screens 360px wide.

### Added

- The readme shows what each feature does with real command output, a diagram of how a finding reaches the next session, a command summary and current screenshots of the review queue, the task board, findings and the graph.
- `docs/brand/record-screens.mjs` takes the viewer screenshots from a store of invented records.
- A short terminal replay on the home page shows a finding recorded in one session and brought back by the hooks in the next. It is a scripted replay of real CLI output from a throwaway store, recorded by `docs/brand/record-demo.mjs`, and says so.

- Findings can link to files and a commit: `--path` and `--commit` on `vg add-finding` and `vg finding edit`, `paths` and `commit` in MCP and the web API. With the project's repository known, set by `vg project repo` or learned by the session-start hook, a finding whose linked files changed or were deleted since its commit is marked as possibly out of date in search results, both hooks, the review queue (as `stale`) and the viewer. Approving it, `--commit HEAD`, or Mark checked in the viewer moves the link to the current commit. Paths are stored relative to the repository, and neither stored nor printed paths are ever absolute; the repository's location stays in a local, unsynced `.repos.json`.

- Duplicate findings are refused. Adding a finding whose text is already in use in the project, through the CLI, MCP, the web API or the viewer, fails with the existing finding's ID. A finding that reads the same as one there, with the same content words apart from filler words, endings, order and spelling slips, is refused with the close findings listed: add it with `--force` (`force` in MCP and the API) if it is different, or with `--supersedes ID` (`supersedes`) to record it as the replacement. The viewer offers both. The check is plain word comparison, tuned on a labelled fixture to have no false positives; numbers, negation and opposite words always keep findings apart.
- Imports leave out findings whose text is already in use under another ID, pointing links at the one kept, and report the ones that read the same as a finding there. `vg import-md` lists them in its preview.

- Suggested findings. Agents pass `suggestions` to the MCP `session_end` tool, or call the new `suggest_findings` tool, to hand over findings worth keeping. Each waits in the review queue as a suggestion and stays out of search and the hooks until someone approves it; duplicates of existing findings are skipped. The CLI has `vg session end ID SUMMARY --suggest TEXT` and `vg suggest`, the web API `POST /api/suggestions`, and the viewer marks suggestions and their session in Findings and Review. The instructions snippet asks agents to suggest at session end.
- `vg install claude --capture` registers a Stop hook that asks the agent, once per session, to suggest findings. It never stops the agent twice in a row and records nothing itself.

- An animated replay of the graph in the readme and the name page, showing findings turn from copper to green, with `docs/brand/record-patina.mjs` to record it again.
- The replay GIF plays more slowly over a flat background, opens with copper findings already on screen and shows the age legend, so the change from copper to green is easier to follow.
- The brand tokens add `--vg-azurite`, `--vg-brass` and `--vg-pewter` for finding types, and follow a `data-theme` attribute on the root element as well as the system setting.
- `vg install` configures Codex CLI, Gemini CLI, GitHub Copilot in VS Code, Devin (formerly Windsurf), Cline CLI, Continue, Kiro, opencode and Roo Code as well as Claude Code. It adds prompt and session-start hooks where the agent documents command hooks that add context, and MCP only elsewhere, saying so in the preview. `vg install --list` shows each client, and `--rules` adds a short instructions snippet. All files are written or none are, and Codex's TOML is appended to, never rewritten. The table in docs/agents.md marks every entry as checked against the agent's docs but not yet tested with a live client.
- The prompt and session-start hooks reply with the event name the host sent, such as `BeforeAgent`.
- Search matches abbreviations the store spells out, common engineering synonyms and typos, and ranks by how much of the query a match covers. `vg search --exact` and the MCP `exact` flag turn this off. On the relevance fixture, MRR rises from 0.89 to 0.99.
- `vg import-md` imports findings and tasks from Markdown files and folders, including findings files kept by similar tools, previewing first and skipping what the project already has.
- `vg tui`, a terminal dashboard with projects, findings, search and a finding view with its history, using no extra packages.
- Automatic retention: `retention.archiveAfterDays` archives quiet projects and `retention.expireAfterDays` moves long-withdrawn findings to the trash. `vg maintain` previews or applies it, `vg sync` runs it before committing and has `--dry-run`, and the viewer's Store view has **Tidy up**. Superseding and retracting now record the date of the change.
- `vg install claude` adds the MCP server and prompt hooks to the `claude` client's project or user settings, previewing first and backing up what it changes.
- CI on Node.js 22 and 24, with a job that runs the viewer test in Chromium and Firefox and fails the build when it fails.
- A security policy, issue templates and a release checklist.

- A documentation site, built from the Markdown in the repository by `scripts/build-site.mjs` with no dependencies and published to GitHub Pages: search that works offline, a table of contents that follows the page, light and dark themes, highlighted and copyable code, and pages that work on a 360px screen and in print.
- Generated reference pages: every CLI command with its options, exit codes and a real `--json` result, every MCP tool with its input schema and a real result, the settings, the web API routes, a page per agent with the exact files it writes, and a worked example of the store's files. `scripts/gen-reference.mjs` writes them by running the CLI and the MCP server against a throwaway store, and a test fails when they are out of date.
- Guides for working with an agent, sync and teams, importing notes, retention and review, backup and upgrading, and pages on the file formats, the web API and search internals.
- Documentation checks in `npm test`: links and anchors, samples marked runnable run against a throwaway store, and repeated words.

### Fixed

- `vg init` and `vg install` stop while planning, naming the file and key, when a folder on a configuration file's path is a regular file. On Windows this used to get as far as writing and end with "Operation failed.", and cleaning up after a failed write could hide the real error.
- An unexpected file system error names the file and the error code instead of only "Operation failed.".

- An empty or blank `VERDIGRIS_HOME` means the default store at `~/.verdigris`, instead of making the current folder the store. A blank `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME` or `CLINE_MCP_SETTINGS_PATH` also falls back to the client's default folder.
- `vg status`, `vg stats`, the MCP `store_stats` tool and the viewer's project and store counts give the same number as the review queue. They left out findings whose linked files changed, counted a low-confidence finding that was also in conflict twice, and counted retracted or superseded findings that still carried a review flag.
- CLI messages use the singular for one: `vg project import` printed "1 tasks", and `vg status`, `vg trash empty`, `vg prune` and the terminal dashboard did the same for items, trash items, ended sessions, findings and open tasks.

- `vg install` and `vg init` previews show only the entries they would add, with the key and file for each, instead of the whole merged file. Existing values, such as tokens in `~/.claude.json`, other servers' settings or the env of a verdigris entry already there, are never printed. `--json` previews give `create` and a list of `changes` in place of `content`. A preview where every file is already set up ends with "Nothing would change."
- A Codex table written by an older version previews only the `env_vars` line it gains.
- `vg import-md` skips phren's generated digest blocks (`phren:now` and `phren:knows` markers) instead of importing them as findings. A start marker with no end hides only itself.

- `vg import-md` reads type tags with a scope, such as `[context: billing]`, as written by other memory tools, instead of keeping them in the text.

- Sync no longer commits an empty file when a findings or task file larger than 1 MiB changed on both sides. Git versions are read without a size limit, an unreadable version stops the sync, and a combined result that is empty or far smaller than both sides is reported as a conflict.
- The installer no longer overwrites a settings file that another program changed while the install ran; it stops and leaves the change in place.
- A project import validates every field before it creates anything and is all-or-nothing, so a rejected import leaves no empty project behind.
- Markdown import no longer drops a task whose text matches a finding.
- A sync preview no longer sets the branch's upstream, and an install preview no longer creates or commits a store.
- The Codex install forwards `VERDIGRIS_HOME` to the server, and the Claude user configuration and instructions paths honour `CLAUDE_CONFIG_DIR`.
- The documentation site renders bold text that wraps a link.
- The viewer's live updates notice every change to a store file. The server watched the store recursively, and on Linux that watch lost track of a file once it had been replaced by an atomic save, so later edits went unseen until a reload. It now watches each folder of the store directly.
- A live update no longer replaces the settings field you are typing in, and saving or resetting a setting keeps whatever you typed in the others meanwhile.
- A live update that changes nothing leaves the project cards in place, so a click on one is not lost.

## 0.1.0 - 2026-12-06

First release.

### Store

- Projects, findings, tasks and sessions kept as Markdown and JSON in a Git repository, with a disposable SQLite full-text index.
- Finding types with age-weighted search, and a lifecycle: supersede, retract, contradict and reinstate, with history in both directions.
- Pinned findings that never lose weight with age, and a review queue for findings recorded with low confidence or in conflict, with approve and reject.
- Editing finding text and type, and editing, reopening, reordering and removing tasks.
- Renaming, archiving and deleting projects, and exporting or importing a project as JSON, merging into an existing project if you choose.
- A trash for removed findings, tasks and projects, with restore, prune and empty.
- `config.json` for the retention window, the review threshold and the prompt hook's score floor, result count and keyword rules.
- Store stats, `vg init` to set up Git and preview the workspace configuration, and `vg sync` to commit, pull and push.

### CLI

- `vg` and `verdigris` commands for every store action, with help for each command and family, and `--version`.
- `--json` on every command, including `init`. Errors under `--json` are a JSON object on standard error.
- Exit codes: 0 ok, 1 failure, 2 usage, 3 not found, 4 invalid input, 5 conflict or busy store. Error messages never contain file paths.
- `vg status`, `vg stats`, `vg open`, and completions for bash, zsh and fish.
- Colour in the brand's tones, off for pipes, `NO_COLOR` and `TERM=dumb`.

### MCP and hooks

- An MCP server on stdio with 36 tools for projects, findings, review, tasks, sessions, stats, settings and trash.
- Prompt and session-start hooks. Session start brings in pinned truths and the last handoff.

### Viewer

- A local web viewer behind a per-run token, with a strict content security policy and nothing loaded from the network.
- Views for projects, findings, review, a task board, a graph of shared terms with time replay, and store settings.
- A command palette, a finding drawer with history, bulk actions, undo, drag and drop and keyboard moves on the task board, and project settings with delete confirmation.
- Light and dark themes, a print stylesheet, reduced motion, layouts down to 360px, and keyboard access throughout.

### Documentation and brand

- The copper-facet mark, light, dark and mono wordmarks, icons and shared design tokens.
- Guides for getting started, concepts, the CLI, MCP tools, hooks, the viewer, the store and Git, configuration, security, troubleshooting, architecture and the brand, with screenshots of the viewer.
