# Development guide

The shared contract lives in `src/core/types.ts`. Start with the contract when changing the shape of a finding, task, session or graph. The CLI, tool server, hooks and HTTP handlers share store methods. Check all affected callers.

Tests live in `test/`. Add source-format cases for parser changes, CLI and MCP round trips for new operations, and HTTP coverage for validation and authentication. For web work, use a temporary store and test both the served assets and keyboard flow. Screenshots in `docs/screenshots/` come from the running viewer at 1280 by 800 in the light theme, with a store of sample records and no real project data. They are taken with the faint background noise switched off, by setting the `--noise` custom property on the root element, which keeps the four files under 1 MB together. Retake them when a view they show changes. The replay GIF, `patina.gif`, is recorded by `docs/brand/record-patina.mjs` at 900 by 520; see [CONTRIBUTING](../CONTRIBUTING.md).

The build emits JavaScript in `dist/` and copies the static viewer assets. The editable sources are under `src/`. The CSS and JSON token files have matching names and values. Refresh the brand guide’s contrast table if text or background colours change.

[Setup and checks](../CONTRIBUTING.md) · [Architecture](architecture.md)
