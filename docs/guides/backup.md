# Back up and restore

Everything Verdigris knows is in the store folder, `~/.verdigris` unless `VERDIGRIS_HOME` says otherwise. Back that folder up and you have backed up Verdigris. There is no database to dump: the search index inside it is rebuilt from the files.

## Three ways to keep a copy

| Method | Keeps | Good for |
|---|---|---|
| A Git remote and `vg sync` | Findings, tasks, summaries, sessions and settings, with full history | Everyday use, and a second machine. See [sync](sync.md). |
| Copying the folder | Everything, including the trash and the Git history | A point-in-time snapshot, or your usual file backup tool. |
| `vg project export` | One project's summary, findings and tasks as JSON | Moving a project to another store, or sharing it. |

Your usual backup tool can copy the store folder as it is. Leave out `.index.db` and its companion files if you like; they are rebuilt on the next search.

## Export and import a project

An export is a JSON object with format `verdigris-project`, version 1, the project name, when it was exported, the summary, findings and tasks. Settings, sessions and the trash are not part of it.

```sh runnable expect="billing-copy"
vg project add billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg tasks add billing "Write the reconciliation runbook"
vg project export billing --out billing.json
vg project import billing.json --as billing-copy
vg project show billing-copy
```

Importing into an existing project needs `--merge`. Merging keeps the destination's summary and skips records whose IDs it already has, so importing the same export twice adds nothing. A finding in use whose text is already in use there under another ID is left out too, and links to it point at the one kept. One that only reads the same as a finding there is imported and reported, so you can supersede one of the two.

## Restore a whole store

1. Stop anything using the store: the viewer, and agents with the MCP server running.
2. Put the copy in place, or clone your remote: `git clone REMOTE ~/.verdigris`.
3. Rebuild the index and check the store:

```sh runnable expect="ids"
vg project add billing
vg reindex
vg doctor --json
```

`vg doctor` checks that the store exists and can be read, that the index answers, and that no finding or task ID appears twice.

## Restore one thing

Removed findings, tasks and projects wait in the trash for `retentionDays`, 30 days by default:

```sh runnable expect="Restored"
vg project add billing
id=$(vg add-finding billing "Draft note" --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
vg finding remove billing "$id"
vg trash
entry=$(vg trash --json | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].id')
vg trash restore "$entry"
```

After that, use Git in the store: every sync is a commit, so `git log -p billing/FINDINGS.md` shows each change to a project's findings, and `git show COMMIT:billing/FINDINGS.md` an earlier version of the file.

## Delete for good

> [!CAUTION]
> Removing something keeps its text in the trash, and Git keeps every version that was synced.

To remove sensitive text completely, empty the trash with `vg trash empty`, then rewrite or replace the store's Git history and its remote. The [security model](../security.md) explains what is stored where.

[Store layout and Git sync](../store.md) · [Store file formats](../formats.md)
