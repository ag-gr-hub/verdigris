# Import notes you already keep

Most projects already have notes somewhere: a `DECISIONS.md`, a folder of meeting notes, a findings file from another memory tool. `vg import-md` turns them into findings and tasks without retyping, and it is safe to run again.

## Preview, then apply

Point it at files or folders. It reads them, prints what it would add, and writes nothing until you add `--apply`:

```sh runnable expect="Card retries count against the issuer limit|Write the reconciliation runbook"
mkdir -p notes
cat > notes/billing.md <<'NOTES'
# Billing notes

## Decisions

- Store money as integer cents.
- Invoices are numbered per legal entity.

## Pitfalls

- Card retries count against the issuer limit.

## 2026-03-04

Settlement files arrive after 02:00 UTC.

- [ ] Write the reconciliation runbook
NOTES
vg import-md billing notes/
vg import-md billing notes/ --apply
vg findings billing
vg tasks list billing
```

The project is created if it does not exist.

## How notes are read

- Each list item or paragraph becomes a finding. Indented lines and nested items join the item above them.
- Checkboxes become tasks: `- [ ]` open, `- [x]` done.
- A heading such as `## 2026-03-04` dates the items under it. A heading such as `## Decisions`, `## Pitfalls`, `## Patterns`, `## Bugs`, `## Workarounds` or `## Context` types them until the next heading at the same level. Anything else is dated from the file's modification time.
- An item that starts with `[pitfall]`, `Pitfall:` or `2026-03-04:` sets its own type or date. `--type` types anything left untyped.
- Code blocks, tables, front matter and HTML comments are skipped, and so are the digests phren generates between `<!-- phren:now:start -->` and `<!-- phren:now:end -->` or the `phren:knows` markers. A start marker with no end hides only itself. Folders are read recursively, skipping hidden folders and `node_modules`.
- Findings files kept by other tools, with typed bullets and an ID comment under date headings, are recognised. Their superseded, retracted, struck-through or folded entries are left out and counted.
- Every imported finding records `import:` and the file it came from as its source.

## Running it again

Items whose text is already in the project, as a finding or a task, are skipped, so a second run adds only what is new. A finding that only reads the same as one already there is still imported; the report lists it next to the old one so you can supersede or remove one of them. That makes it safe to import a notes folder you keep editing:

```sh runnable expect="Nothing new"
mkdir -p notes
printf '%s\n' '## Decisions' '' '- Store money as integer cents.' > notes/billing.md
vg import-md billing notes/ --apply
vg import-md billing notes/ --apply
```

## After importing

Look through the result before you rely on it. Imported notes are often longer and vaguer than findings written for the purpose.

- Split items that say several things, and give each a type: `vg finding edit billing ID --type decision`.
- Retract what is no longer true, with a reason, rather than removing it.
- Pin the few that must never fade.

The [CLI reference](../cli.md#importing-markdown-notes) has the full rules and the [viewer](../web.md) is the quickest place to tidy many findings at once, with bulk type changes.

[Get started](../getting-started.md) · [Concepts](../concepts.md)
