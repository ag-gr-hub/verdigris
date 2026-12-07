# Contributing

Use Node.js 22.13 or newer and Git. Install dependencies from the checkout. Run the build, typecheck and full test suite before sending a change.

```sh
npm install
npm run build
npm run typecheck
npm test
```

Use a throwaway store for manual trials. Keep Git operations inside that store for sync tests. Preserve existing Markdown, metadata and stable record IDs when changing parsers or lifecycle operations. Test through the user-facing command, tool or viewer action as well as the core method. Update the relevant reference when an argument, default or response changes.

[Development guide](docs/contributing.md) · [Architecture](docs/architecture.md) · [Brand assets](docs/brand.md)
