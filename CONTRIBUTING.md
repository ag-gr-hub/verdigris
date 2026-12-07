# Contributing

Use Node.js 22.13 or newer and Git. Install dependencies from the checkout. Run the build, typecheck and full test suite before sending a change.

```sh
npm install
npm run build
npm run typecheck
npm test
```

`npm test` runs 110 tests. `test/ui.browser.test.ts` drives the viewer in Chromium and is skipped unless Playwright can be found, either installed in this checkout or in the `node_modules` folder named by `PLAYWRIGHT_MODULE_DIR`. With it, the suite reports 120 passing:

```sh
PLAYWRIGHT_MODULE_DIR=/path/to/node_modules npm test
```

The browser test runs in Chromium unless `VG_BROWSERS` names others, for example `VG_BROWSERS=chromium,firefox,webkit`. An engine that is not installed or cannot start is reported as skipped with the reason.

The search benchmark is separate: `node --no-warnings --experimental-strip-types test/bench.core.ts`. Compare it before and after changes to parsing, indexing or search.

Use a throwaway store for manual trials. Keep Git operations inside that store for sync tests. Preserve existing Markdown, metadata and stable record IDs when changing parsers or lifecycle operations. Test through the user-facing command, tool or viewer action as well as the core method. Update the relevant reference when an argument, default or response changes.

[Development guide](docs/contributing.md) · [Architecture](docs/architecture.md) · [Brand assets](docs/brand.md)
