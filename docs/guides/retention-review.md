# Retention and review

A memory that only grows becomes noise. Verdigris gives you two habits to keep it useful: a review queue for findings nobody has vouched for yet, and retention settings that tidy away what is clearly finished. Neither deletes anything you cannot get back for a while.

## The review queue

A finding waits for review when:

- an agent suggested it, at the end of a session or with `suggest_findings`, or someone ran `vg suggest`. Suggestions stay out of search and the hooks until approved;
- it was recorded with a confidence below `reviewBelow`, 0.5 by default, as agents do when they are guessing;
- it is in conflict with another finding, after `vg contradict` or the MCP `contradict_finding` tool.

```sh runnable expect="Settlement files may arrive on Sundays|Retries are free"
vg project add billing
vg add-finding billing "Settlement files may arrive on Sundays" --type context --confidence 0.3
a=$(vg add-finding billing "Card retries count against the issuer limit" --type pitfall --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
b=$(vg add-finding billing "Retries are free" --type pitfall --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
vg contradict billing "$b" "$a" "The card network docs say otherwise"
vg review billing
```

For each item, check the linked records, then:

- **approve** it to keep it: `vg review approve billing ID`. For a conflict, the approved side wins and its unresolved opponents are superseded;
- **reject** it to retract it with a reason: `vg review reject billing ID "reason"`.

The viewer's Review view shows the same queue with the reason for each item, and the count beside Review in the navigation tells you when it needs attention.

```sh runnable expect="Card retries count against the issuer limit"
vg project add billing
a=$(vg add-finding billing "Card retries count against the issuer limit" --type pitfall --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
b=$(vg add-finding billing "Retries are free" --type pitfall --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
vg contradict billing "$b" "$a" "The card network docs say otherwise"
vg review approve billing "$a"
vg findings billing
```

## Supersede, retract, remove

| When | Do | Effect |
|---|---|---|
| A newer finding replaces an older one | `vg supersede billing OLD NEW` | The old one leaves search but stays in the history of the new one. |
| A finding was wrong | `vg retract billing ID "reason"` | It leaves search; the text and the reason stay. |
| A finding was a mistake to record at all | `vg finding remove billing ID` | It goes to the trash and can be restored until the trash is pruned. |

Prefer superseding and retracting: they keep the reasoning, which is often what someone needs a year later. `vg finding reinstate` undoes either.

## Automatic retention

Three settings decide what tidies itself. All are off or generous by default:

| Setting | Default | Effect |
|---|---|---|
| `retentionDays` | 30 | Removed items stay in the trash, and ended sessions are kept, this many days. |
| `retention.archiveAfterDays` | 0 (off) | Archive a project with no new finding, task or session for this many days. |
| `retention.expireAfterDays` | 0 (off) | Move a finding to the trash this many days after it was superseded or retracted. Pinned findings are kept. |

`vg maintain` applies them in one pass, and previews unless you add `--apply`:

```sh runnable expect="applied"
vg config set retention.expireAfterDays 180
vg config set retention.archiveAfterDays 365
vg maintain
vg maintain --apply --json
```

`vg sync` runs the same maintenance before it commits, so a synced store tidies itself. In the viewer, **Tidy up** in the Store view previews first and applies on a second press.

Archiving and expiry can be undone: `vg project unarchive NAME` brings a project back, and expired findings wait in the trash for `retentionDays` before pruning deletes them for good.

## A weekly routine

1. `vg review` and settle what is waiting.
2. Skim new findings in the viewer's Findings view, newest first. Fix types and wording; supersede what changed.
3. `vg sync`, which also applies retention.

[Concepts](../concepts.md) · [Configuration](../configuration.md)
