# Development guide

This page is for changing Verdigris itself. [CONTRIBUTING](../CONTRIBUTING.md) has the setup and the checks to run before sending a change; [architecture](architecture.md) has the module map.

## Build and run from the checkout

```sh
npm install
npm run build        # TypeScript to dist/, plus the viewer's static files
npm run typecheck
npm test
```

During development you can skip the build. Node runs the TypeScript sources directly:

```sh
node --no-warnings --experimental-strip-types src/cli/main.ts search settlement
```

Always point `VERDIGRIS_HOME` at a throwaway folder while trying things, so your own store is never touched.

## The test matrix

| Command | What it covers | Where it runs |
|---|---|---|
| `npm test` | Every `test/*.test.ts`: store, formats, search, sync between two clones, CLI, installs, TUI, MCP, hooks, web API, packaging, the viewer's static checks, the brand audit and the documentation gates | CI on Node.js 22 and 24 |
| `test/ui.browser.test.ts` | The viewer in real browsers: navigation, bulk actions, drawers, settings, live updates, keyboard, themes and a 360px screen | CI in Chromium and Firefox; locally when Playwright is found |
| `test/bench.core.ts` | Indexing and search timings on a synthetic store | By hand, before and after search changes |
| `test/bench.relevance.ts` | Ranking quality on the fixed queries in `test/fixtures/relevance.json` | By hand; its numbers are in [search internals](search.md#relevance) |

The browser test looks for Playwright in the checkout or in the `node_modules` folder named by `PLAYWRIGHT_MODULE_DIR`, and runs in the browsers `VG_BROWSERS` names, Chromium by default:

```sh
PLAYWRIGHT_MODULE_DIR=/path/to/node_modules VG_BROWSERS=chromium,firefox \
  node --no-warnings --test --experimental-strip-types test/ui.browser.test.ts
```

Tests never touch your own store or agent configuration: each one makes a temporary store and home folder and removes it afterwards.

## The documentation

The Markdown in `docs/` is the source of the [documentation site](https://ag-gr-hub.github.io/verdigris/). Parts of it are generated, between `<!-- generated:NAME -->` markers, or as whole files that say so in their first line: the CLI commands, options, exit codes and `--json` examples, the MCP tools with real results, the settings, the web API routes, the agent pages, the age weights, the relevance table and the store example. Do not edit those parts by hand. Change the code, then regenerate:

```sh
node --no-warnings --experimental-strip-types scripts/gen-reference.mjs
```

The generator runs every command and tool against a throwaway store and replaces the marked regions. `npm test` runs it with `--check` and fails when the committed docs differ from what it would write.

Build and preview the site with:

```sh
node scripts/build-site.mjs
node scripts/serve-site.mjs      # http://127.0.0.1:4800/verdigris/
```

`npm test` also checks the docs: every link and anchor resolves, every sample marked `runnable` runs against a throwaway store, no word is repeated by mistake. To mark a sample as runnable, add `runnable` after the language, and optionally `expect="text|other text"` for output it must print:

````markdown
```sh runnable expect="Created billing"
vg project add billing
```
````

## Add an agent client

Each agent `vg install` knows is one entry in `CLIENTS` in `src/cli/clients.ts`:

1. Read the agent's own documentation for where it reads MCP servers, hooks and rules, at project and user scope. Note what it does not document; do not guess a format.
2. Add an entry with an `id`, a display `name`, the date you checked its docs as `verified`, a `hooks` line saying what automatic context it gets, and a function per scope returning the changes. Reuse the helpers already there: `standard()` for the common `mcpServers` JSON shape, `json()` with `hooksEdit()` from `init.ts` for hook settings, `block()` for a rules file, and a `toml-mcp` change for Codex-style TOML, which is appended to and never rewritten.
3. Add `notes` for anything the user must do by hand, such as trusting the hooks.
4. Add cases to `test/cli.install.test.ts`: the preview, applying into a temporary home, a second apply changing nothing, and existing settings kept.
5. Regenerate the docs. The agent gets its own page under `docs/agents/` and a row in the [agents](agents.md) table.

## Add an MCP tool

Tools are registered in `src/mcp/server.ts` with `server.tool(name, description, schema, handler)`. Arguments are `zod` 4 schemas, and every list needs a `.max()`; reuse `project`, `id`, `type` and `status`, which carry the limits every other tool uses. Wrap the handler's work in `result()`, which turns the store's errors into tool errors without paths.

1. Put the logic in the store (`src/core/store.ts`) or a core module, not in the tool, so the CLI and the viewer can share it.
2. Register the tool, then add a round trip over stdio to the MCP tests in `test/cli.surfaces.test.ts`.
3. Add an example call to `MCP_EXAMPLES` in `scripts/gen-reference.mjs` and a line in the tool list at the top of [MCP tools](mcp.md). The generator stops with an error naming any tool that has no example or is missing from that list.
4. Regenerate the docs.

## Add a viewer view

The viewer is plain HTML, CSS and JavaScript in `src/web/ui/`, with no framework and a strict content security policy: no inline scripts or styles, and user text only through `textContent`.

1. In `index.html`, add a `.nav-item` button with `data-view="NAME"` and a `<section class="view" id="view-NAME" hidden>`.
2. In `app.js`, add the name to `views` and `TITLES`, load its data in `refresh()` and build its elements with the `el()` helper.
3. If it needs data the API does not serve, add a route to `routes` in `src/web/api.ts`, with its validation, and a description to `API_HELP` in `scripts/gen-reference.mjs`. The generator fails if a route has no description.
4. Take colours from the brand tokens only; `npm test` runs the brand audit over the viewer.
5. Add the view to the browser test's navigation and 360px checks, and to `test/web.api.test.ts` for a new route.

## Screenshots and the replay

Screenshots in `docs/screenshots/` come from the running viewer at 1280 by 800 in the light theme, with a store of invented records and no real project data. `node docs/brand/record-screens.mjs` builds that store with the CLI and takes all six: projects, findings, review, tasks, graph and the command palette. It switches the faint background noise off by setting the `--noise` custom property on the root element, which keeps the six files near 1 MB together. Retake them when a view they show changes. The replay GIF, `patina.gif`, is recorded by `docs/brand/record-patina.mjs` at 900 by 640, and the terminal replay, `demo.gif`, by `docs/brand/record-demo.mjs`; see [CONTRIBUTING](../CONTRIBUTING.md).

The build copies the brand's `tokens.css` into the viewer. The CSS and JSON token files have matching names and values. Refresh the brand guide's contrast table if text or background colours change.

[Setup and checks](../CONTRIBUTING.md) · [Architecture](architecture.md)
