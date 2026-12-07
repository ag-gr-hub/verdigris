# Sync across machines and with a team

The store is a Git repository, so it syncs the way code does: through a remote you control. `vg sync` does the routine work in one command and settles the common case, two machines adding findings at the same time, without asking.

## Set up the remote once

`vg init` makes the store a Git repository with a first commit. Create an empty private repository on your Git host, add it as a remote in the store, and sync:

```sh
vg init
git -C ~/.verdigris remote add origin git@example.com:you/verdigris-store.git
vg sync
```

The first sync pushes to the first remote and sets it as the upstream.

> [!WARNING]
> Use a private remote. The store holds your project notes in plain text, including the text of retracted findings, and Git history keeps everything that was ever synced. See the [security model](../security.md).

## Add a second machine

Clone the remote into the store location on the other machine and sync there. A clone picks up the branch automatically.

```sh
git clone git@example.com:you/verdigris-store.git ~/.verdigris
vg reindex
vg sync
```

The search index is not synced; `vg reindex` builds it straight away, and any search would build it anyway.

## The whole loop, on one computer

This runnable example uses a bare repository in a folder as the remote and two store folders as the two machines:

```sh runnable expect="after settlement|on Sundays|issuer limit"
git init -q --bare remote.git
vg init
git -C "$VERDIGRIS_HOME" remote add origin "$PWD/remote.git"
vg project add billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg sync

git clone -q remote.git laptop
VERDIGRIS_HOME="$PWD/laptop" vg add-finding billing "Settlement files may arrive on Sundays" --type context
vg add-finding billing "Card retries count against the issuer limit" --type pitfall
VERDIGRIS_HOME="$PWD/laptop" vg sync
vg sync
vg findings billing
```

Both machines recorded a finding in `billing/FINDINGS.md` before syncing. The second sync merged them, and the store ends with all three findings.

## What sync does

1. Runs [maintenance](retention-review.md#automatic-retention): archives quiet projects and expires old withdrawn findings, if you turned those on, and prunes the trash.
2. Commits any changes in the store.
3. Fetches and compares with the upstream. If only the upstream moved, it fast-forwards. If both moved, it merges.
4. Pushes.

`vg sync --dry-run` runs the same steps as a preview and reports whether the store is ahead, behind or diverged, without committing, merging or pushing.

## When both sides changed

- **New findings or tasks on both sides**: sync keeps the lines from each side and says which files it combined. Each new finding lands under its date heading.
- **The same finding changed on both sides**, for example retracted on one machine and pinned on the other: both versions are kept, with the same ID. Sync names the ID, and `vg doctor` reports `ids` as failing until you delete the line you do not want from `FINDINGS.md`.
- **Any other file changed on both sides**, such as a project summary or `config.json`: sync cannot settle it line by line. It undoes the merge, keeps your local commits, skips the push and exits with code 5, naming the files. Resolve it with Git in the store, then sync again:

```sh
cd ~/.verdigris
git merge @{u}
# edit the files Git names, then:
git commit -am "Merge store"
vg sync
```

## Sharing with a team

A shared remote works the same way: every member syncs the same store, and concurrent findings merge. Keep in mind:

- Everyone sees everything in the store. Use a store, and a remote, per audience. `VERDIGRIS_HOME` picks the store per shell, so one person can keep a personal store and a team store.
- The trash is local and is not synced. A finding someone removes disappears for everyone at the next sync, but only the person who removed it can restore it from their trash. Prefer retracting with a reason for anything others rely on.
- Agree on project names that match the repositories' folder names, so everyone's hooks find the right project.
- Settings in `config.json` are shared. A conflicting change to them stops sync with exit code 5, as above.

[Store layout and Git sync](../store.md) · [Troubleshooting](../troubleshooting.md)
