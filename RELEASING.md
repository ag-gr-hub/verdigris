# Releasing

Releases are cut from `main` by a maintainer. Once npm is set up (below), the release itself is short:

1. Bump the version and the changelog on `main`, and push `main`.
2. Push the tag `vX.Y.Z`.
3. Approve the run in the Actions tab, if the `npm` environment asks for approval.

The [Publish workflow](.github/workflows/publish.yml) checks the tag, builds, tests and publishes to npm with provenance, then creates the GitHub release from the changelog. The rest of this page is the checklist around it, the one-time setup and the manual path.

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

2. The tag starts the **Publish** workflow. Its first job refuses the release unless all of these hold (`scripts/check-release.mjs`, which you can run yourself first with `node scripts/check-release.mjs --tag v0.2.0`):
   - the tag is `v` plus the version in `package.json`;
   - `CHANGELOG.md` has a dated heading `## 0.2.0 - YYYY-MM-DD` and an `Unreleased` section above it;
   - the tagged commit is on `main`;
   - that version is not on npm yet;
   - the CI workflow (Linux, macOS and Windows on Node.js 22 and 24) passed on a push to `main` for exactly the tagged commit. A CI run still in progress is waited for, up to 30 minutes; a failed, cancelled or missing run refuses the release. So push `main`, let CI go green, then push the tag. Locally, add `--require-ci` with `GITHUB_TOKEN` and `GITHUB_REPOSITORY=ag-gr-hub/verdigris` set to check this too.

   A prerelease version such as `0.2.0-rc.1`, tagged `v0.2.0-rc.1`, is published under the npm dist-tag `next` and marked as a prerelease on GitHub; anything else goes to `latest`. Tags of any other shape are refused.
3. It then builds, typechecks, runs the full tests including the browser suite and the package check, and lists what will ship.
4. The publish job waits for approval in the `npm` environment, if you set one up, and runs `npm publish --access public --provenance`.
5. Once published, it creates the GitHub release for the tag with the changelog section as notes, unless that release already exists.

Only one publish runs at a time. To rehearse, run **Publish** from the Actions tab with **Dry run** ticked (the default). It does everything except the real publish, using `npm publish --dry-run`, and creates no release. On a branch with the tag field empty it checks `v` plus the version in `package.json` against the branch's head.

If a run fails before publishing, fix the problem, then delete and push the tag again. If it fails after publishing, do not retag: create the GitHub release by hand, or fix forward in a patch release.

## Setting up npm (once)

npm trusted publishers can only be configured on npmjs.com after the package exists, so the first publish is manual (see below). Then:

1. On npmjs.com, open the package: **verdigris → Settings → Trusted Publisher**, choose **GitHub Actions**, and enter:
   - Organization or user: `ag-gr-hub`
   - Repository: `verdigris`
   - Workflow filename: `publish.yml`
   - Environment name: `npm` (optional; leave it empty to allow any)
2. Save. The workflow then publishes with a short-lived OIDC token and no stored secret, and npm shows provenance for each version. npm does not check these fields when you save them: a mismatch shows up only at publish time, as `ENEEDAUTH` or `E404`.

What trusted publishing needs, all of which the workflow and the package already have: a GitHub-hosted runner (self-hosted runners are not supported), `id-token: write` on the publishing job, npm 11.5.1 or newer (the workflow upgrades npm when Node.js 22's is older) on Node.js 22.14 or newer, `repository.url` in `package.json` matching this repository exactly, and the workflow file named `publish.yml`. Every field is case-sensitive. A newly configured trusted publisher must complete a publish within two days or it expires.
3. Optionally, under **Settings → Publishing access**, require two-factor authentication and disallow tokens, so only the trusted publisher can publish.

To require approval before each publish, in GitHub open **Settings → Environments → New environment**, name it `npm`, tick **Required reviewers** and add yourself. The workflow creates the environment on first use if it does not exist, and runs without waiting when it has no protection rules.

The publish job has two mutually exclusive steps, and the `NPM_TOKEN` secret decides which runs:

- **Trusted publishing**, the default, runs when `NPM_TOKEN` is not set. No token is set anywhere: the workflow does not use setup-node's `registry-url`, whose `.npmrc` would carry `_authToken=${NODE_AUTH_TOKEN}`, so nothing can stand in the way of npm's OIDC exchange.
- **Token**, opt-in, runs only when the `NPM_TOKEN` secret is set and not empty. The token goes into a temporary `.npmrc` used by that step alone and is never printed.

To use a token instead, create a granular access token on npmjs.com with publish rights to `verdigris`, and add it as the repository or `npm` environment secret `NPM_TOKEN`. Remove the secret to go back to trusted publishing. Prefer trusted publishing: there is no secret to leak or rotate, and with **Settings → Publishing access** set to disallow tokens, a leaked token cannot publish.

## Publishing by hand (first release, or fallback)

Use this for the first release, before the trusted publisher exists, or if the workflow cannot be used. `prepack` builds `dist/` first. Use an account with two-factor authentication, from a clean checkout of the tag:

```sh
git checkout v0.2.0
npm ci
node scripts/check-release.mjs --tag v0.2.0 --notes-out release-notes.md
npm publish --access public
gh release create v0.2.0 --verify-tag --title 0.2.0 --notes-file release-notes.md
```

The check writes the changelog section to `release-notes.md` for the GitHub release. The name `verdigris` must be available or owned by the publishing account; `npm view verdigris` should answer 404 before the first release.

## After the release

Check that `npm view verdigris version` shows the new version and that the package page on npmjs.com shows provenance from this repository. Then install the published package into a scratch prefix and run `vg --version`, `vg init --json` and `vg web --no-open` against a throwaway `VERDIGRIS_HOME`. If anything is wrong, fix it in a patch release rather than republishing the same version.
