# Store layout and Git sync

```text
~/.verdigris/
  billing/
    summary.md
    FINDINGS.md
    tasks.md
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

`vg init` initializes Git inside the store. Configure the remote there using your normal Git workflow. `vg sync` stages store changes and commits when there is anything to record. With a remote and tracking branch, it pulls with rebase and then pushes. On the first push without an upstream it uses the first remote and sets upstream tracking. With no remote it stops after the local commit.

A successful local commit can precede a failed pull or push. Resolve divergence or authentication in the store repository and retry. The sync process disables interactive Git credential prompts. The store’s ignore file excludes disposable SQLite and lock files.
