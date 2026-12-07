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

`vg init` initializes Git inside the store. Configure the remote there using your normal Git workflow. `vg sync` first runs maintenance (see [automatic retention](configuration.md#automatic-retention)), then stages store changes and commits when there is anything to record. With a remote and tracking branch, it pulls with rebase and then pushes. On the first push without an upstream it uses the first remote and sets upstream tracking. With no remote it stops after the local commit.

A successful local commit can precede a failed pull or push. Resolve divergence or authentication in the store repository and retry. The sync process disables interactive Git credential prompts. The store’s ignore file excludes disposable SQLite and lock files.

## Archive, trash and transfer

Archiving moves a project under `.archive/` and removes it from ordinary project listings. Unarchiving returns it to the active store. Deleting a project, finding or task creates a trash entry. Its ID identifies the removal for restoration. Trash is local and excluded from Git sync. Pruning permanently removes expired trash and ended session records according to the retention setting.

A project export is a JSON object with format `verdigris-project`, version `1`, the project name, an export timestamp, summary, findings and tasks. Store configuration, sessions and trash are outside this format. Import into a fresh project name or explicitly merge into an existing project. Merge preserves the destination summary and skips existing record IDs. For a complete byte-for-byte backup, copy the store itself: a project export represents records, so hand-written Markdown outside them is not part of the transfer.

To try an export without changing the original project, run the following in a scratch directory. Choose a new destination name and a filename you can overwrite.

```sh
vg project export billing --out billing.json
vg project import billing.json --as billing-copy
vg project show billing-copy
```
