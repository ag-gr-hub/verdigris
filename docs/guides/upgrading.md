# Upgrading

An upgrade replaces the program and leaves the store alone. The store is plain Markdown and JSON, read the same way by every version so far, and the search index rebuilds itself when its layout changes.

## Before you start

Sync or copy the store, so you can go back if something looks wrong. The [backup guide](backup.md) covers both.

```sh
vg sync
```

Read the [changelog](../../CHANGELOG.md) for the versions you are skipping. Changes that ask anything of you, such as a newer Node.js, are listed under **Changed**.

## Upgrade from a checkout

Verdigris is installed from its Git repository. Pull, install and build; `npm link` already points `vg` and `verdigris` at the build, so there is nothing to relink:

```sh
cd path/to/verdigris
git pull
npm install
npm run build
vg --version
```

Version 0.1.0 and later need Node.js 22.13 or newer.

## After upgrading

Check the store and the index:

```sh runnable expect="Rebuilt the search index|ids"
vg project add billing
vg doctor --json || vg reindex
vg doctor --json
```

`vg doctor` exits with code 1 if a check fails. `index` fails when there is no index yet, as on a store nobody has searched; `vg reindex` builds it. You do not need to reindex after an upgrade: when a version changes the search index's layout, the first search drops the old index and builds a new one from the files.

## Agent configuration

`vg install` writes configuration that runs the `verdigris` command, not a path to a particular version, so an upgrade keeps working without reinstalling. When the changelog says an agent gained support, for example prompt hooks where it had only MCP before, preview the install again to see what would change, and apply it if you want it:

```sh runnable
vg install claude
```

The preview lists each file it would change and the entries it would add there, and leaves them alone until you add `--apply`.

## Going back

Check out the earlier commit and build again. Stores written by a newer version stay readable: an older version keeps metadata keys it does not know as they are, and ignores settings it does not know.

```sh
git checkout COMMIT
npm install
npm run build
```

[Install](../getting-started.md) · [Troubleshooting](../troubleshooting.md)
