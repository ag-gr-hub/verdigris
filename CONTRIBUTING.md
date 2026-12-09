# Contributing

Use Node.js 22.13 or newer and Git. Install dependencies from the checkout. Run the build, typecheck and full test suite before sending a change.

```sh
npm install
npm run build
npm run typecheck
npm test
```

`npm test` runs 210 tests. `test/ui.browser.test.ts` drives the viewer in Chromium through 11 checks and is skipped unless Playwright can be found, either installed in this checkout or in the `node_modules` folder named by `PLAYWRIGHT_MODULE_DIR`. With it, the suite reports 221 passing:

```sh
PLAYWRIGHT_MODULE_DIR=/path/to/node_modules npm test
```

The browser test runs in Chromium unless `VG_BROWSERS` names others, for example `VG_BROWSERS=chromium,firefox,webkit`. An engine that is not installed or cannot start is reported as skipped with the reason.

The search benchmarks are separate. `node --no-warnings --experimental-strip-types test/bench.core.ts` times indexing and search on a synthetic store; compare it before and after changes to parsing, indexing or search. `node --no-warnings --experimental-strip-types test/bench.relevance.ts` scores ranking on the fixed queries in `test/fixtures/relevance.json`, with and without expansion; add `--misses` to list the queries whose answer is not first. Queries alternate between a dev split and a held-out split; tune against dev only.

`docs/screenshots/patina.gif` is recorded by `node docs/brand/record-patina.mjs` from a demo store of invented records. It needs Playwright, found the same way, and the gifenc encoder installed outside the checkout with `npm install --prefix "${TMPDIR:-/tmp}/verdigris-gif-tools" gifenc@1.0.3 pngjs@7.0.0`; the script's header has the details. Rerecord it when the graph or the age ramp changes. `docs/screenshots/demo.gif`, the terminal replay on the home page, is recorded the same way by `node docs/brand/record-demo.mjs`, which runs the commands it shows against a throwaway store and fails if the result reaches 1.5 MB. Rerecord it when the output of those commands changes.

The viewer screenshots in `docs/screenshots/` are taken by `node docs/brand/record-screens.mjs`, which needs only Playwright. It builds a store of invented records with the CLI and fails if the page logs an error. Retake them when a view they show changes.

The documentation tests check that the generated parts of `docs/` match the code, run every sample marked `runnable` against a throwaway store, and build the site, checking every link and anchor. After changing a command, a tool, a setting or an API route, regenerate the reference and commit the result:

```sh
node --no-warnings --experimental-strip-types scripts/gen-reference.mjs
node scripts/build-site.mjs && node scripts/serve-site.mjs   # preview at http://127.0.0.1:4800/verdigris/
```

[The development guide](docs/contributing.md#the-documentation) explains the markers and how to mark a sample as runnable.

Use a throwaway store for manual trials. Keep Git operations inside that store for sync tests. Preserve existing Markdown, metadata and stable record IDs when changing parsers or lifecycle operations. Test through the user-facing command, tool or viewer action as well as the core method. Update the relevant reference when an argument, default or response changes.

[Development guide](docs/contributing.md) · [Architecture](docs/architecture.md) · [Brand assets](docs/brand.md)
