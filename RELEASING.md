# Releasing

Releases are cut from `main` by a maintainer. These steps are a checklist; nothing here runs automatically.

## Before the release

1. Make sure CI is green on `main` for Node.js 22 and 24.
2. Run the checks locally from a clean tree:

   ```sh
   git status            # nothing uncommitted
   npm ci
   npm run build
   npm run typecheck
   npm test
   VG_BROWSERS=chromium,firefox PLAYWRIGHT_MODULE_DIR=/path/to/node_modules npm test
   node --no-warnings --experimental-strip-types test/bench.core.ts
   ```

   Compare the benchmark with the previous release and note any change worth mentioning.
3. Check what will ship. `npm pack --dry-run` should list only `dist/`, `package.json`, `README.md`, `LICENSE` and `CHANGELOG.md`; `test/package.test.ts` checks the same.
4. Retake the screenshots in `docs/screenshots/` if a view they show changed.

## Version and changelog

1. Pick the version: patch for fixes, minor for new capabilities, major for a change to the store format or a removed command, tool or route.
2. In `CHANGELOG.md`, rename the `Unreleased` heading to the version and date, for example `## 0.2.0 - 2027-01-15`, and start a new empty `Unreleased` section above it.
3. Set the version without creating a tag yet:

   ```sh
   npm version 0.2.0 --no-git-tag-version
   ```

4. Commit both files: `git commit -m "Release 0.2.0" package.json package-lock.json CHANGELOG.md`.

## Tag and publish

1. Tag the release commit and push the commit and the tag:

   ```sh
   git tag -a v0.2.0 -m "Release 0.2.0"
   git push origin main v0.2.0
   ```

2. Publish to npm. `prepack` builds `dist/` first. Use an account with two-factor authentication:

   ```sh
   npm publish --access public
   ```

   The name `verdigris` must be available or owned by the publishing account. Check with `npm view verdigris` before the first release.
3. Create a GitHub release from the tag and paste the changelog section into it.

## After the release

Install the published package into a scratch prefix and run `vg --version`, `vg init --json` and `vg web --no-open` against a throwaway `VERDIGRIS_HOME`. If anything is wrong, fix it in a patch release rather than republishing the same version.
