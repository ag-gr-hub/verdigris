# Store layout and Git sync

```text
~/.verdigris/
  billing/
    summary.md
    FINDINGS.md
    tasks.md
  config.json           store preferences, when set
  .archive/             archived projects, when present
  .trash/               recoverable removals, when present
  .sessions/
    <session-id>.json
  .index.db
  .gitignore
  .git/                 after initialization
```

The summary is free-form Markdown. Findings are grouped by date, with optional type tags. Task checkboxes carry their completion state. Inline comments carry stable IDs and lifecycle metadata. Preserve those comments when editing a file by hand.

```markdown
## 2026-12-05

- [decision] Reconcile invoices after settlement <!-- id:f12345678 status:active -->
```

The SQLite database is a disposable search index. Searches refresh it after changes to source files. Use `vg reindex` for an explicit rebuild. Store backups should include Markdown, session records and configuration. Keep sensitive project notes out of public remotes.

## Synchronization

`vg init` initializes Git inside the store. Configure the remote there using your normal Git workflow. `vg sync` first runs maintenance (see [automatic retention](configuration.md#automatic-retention)), then stages store changes and commits when there is anything to record. With a remote, it fetches and compares the store with its upstream branch:

- If only the upstream moved, it fast-forwards.
- If both sides have new commits, the store has diverged and sync merges, keeping both histories.
- If only the store moved, there is nothing to bring in.

It then pushes. On the first push without an upstream it uses the first remote and sets upstream tracking; a clone of a remote that already has the branch picks it up automatically. With no remote it stops after the local commit.

Two machines often record findings or tasks at the same time. When `FINDINGS.md` or `tasks.md` changed on both sides, sync keeps the lines from each side instead of stopping, and says which files it combined. Each new finding lands under its date heading. If both sides changed the same finding, for example one retracted it while the other pinned it, both versions are kept with the same ID. Sync names the ID, and `vg doctor` reports `ids` as failing until you delete the line you do not want. Sync stops instead of combining in two cases: when Git cannot read one of the file's versions, and when the combined result would be empty or far smaller than both sides. It then reports a conflict, exits with code 5 and changes nothing, so a damaged merge is never committed or pushed.

A conflict in any other file, such as a project summary or `config.json`, cannot be settled line by line. Sync then undoes the merge, keeps your local commits, skips the push, and exits with code 5 naming the files. Resolve it with Git in the store, then sync again. A remote with no history in common with the store is refused for the same reason.

`vg sync --dry-run` runs maintenance as a preview, fetches, and reports whether the store is ahead, behind or diverged, without committing, merging or pushing. With `--json`, sync reports the merge as `merge: {upstream, ahead, behind, diverged, merge, unioned, conflicts}` and any repeated IDs as `duplicates`.

A successful local commit can precede a failed pull or push. Resolve authentication or a stopped merge in the store repository and retry. The sync process disables interactive Git credential prompts. The store’s ignore file excludes disposable SQLite and lock files.

## Archive, trash and transfer

Archiving moves a project under `.archive/` and removes it from ordinary project listings. Unarchiving returns it to the active store. Deleting a project, finding or task creates a trash entry. Its ID identifies the removal for restoration. Trash is local and excluded from Git sync. Pruning permanently removes expired trash and ended session records according to the retention setting.

A project export is a JSON object with format `verdigris-project`, version `1`, the project name, an export timestamp, summary, findings and tasks. Store configuration, sessions and trash are outside this format. Import into a fresh project name or explicitly merge into an existing project. Merge preserves the destination summary and skips existing record IDs. For a complete byte-for-byte backup, copy the store itself: a project export represents records, so hand-written Markdown outside them is not part of the transfer.

To try an export without changing the original project, run the following in a scratch directory. Choose a new destination name and a filename you can overwrite.

```sh
vg project export billing --out billing.json
vg project import billing.json --as billing-copy
vg project show billing-copy
```
