# Troubleshooting and FAQ

## Troubleshooting

**The CLI opens an empty store.** Compare the store environment and home directory of the terminal and the host process. A GUI launched from a desktop session may not inherit variables exported in a shell.

**The first commit failed.** Configure a Git author name and email for the account or store repository, then retry initialization. The initial commit uses the configured identity.

**Search misses an edited record.** Check the project name, type and status filters. Verify the record has a valid date heading or ID and that the words appear in indexed content. Search normally notices source edits. For a suspected index problem, run:

```sh
vg reindex
vg doctor --json
```

Doctor reports directory existence, readability, whether it can query the index, and `ids`: whether every finding and task ID appears once. An empty store with no index can fail the index check until the index is built.

**The viewer asks for the printed URL.** Open the full URL from the currently running process, including the fragment. Reloading a stripped URL or using a URL from an earlier run can require opening it again.

**A hook returned nothing.** This is expected for unreadable input, no sufficiently relevant snippets, or a session-start event in an unmatched project. Test the prompt against a known finding. Check that the host passes a JSON object and can find the executable.

**Sync committed locally but could not push.** Check the configured remote, upstream and credentials in the store’s Git repository. Retrying after fixing the remote preserves the local commit.

**Sync stopped with exit code 5.** A file other than `FINDINGS.md` or `tasks.md` changed on both machines. The merge was undone and nothing was pushed. In the store directory, run `git merge @{u}`, settle the named files, commit, then run `vg sync` again.

**An agent does not see the store.** Check that the agent was installed for this folder, or at user scope, with `vg install CLIENT`, and that the folder's name matches a project. The agent starts `verdigris mcp` itself, so `verdigris` must be on the PATH the agent sees, and `VERDIGRIS_HOME`, if you use it, must be set where the agent is started, not only in your shell.

**Doctor reports `ids` failing after a sync.** Both machines changed the same finding or task, and sync kept both versions. Open the project's `FINDINGS.md` or `tasks.md`, find the two lines with the ID that sync named, and delete the one you do not want.

## FAQ

**Does Verdigris send my notes anywhere?**
No. It makes no network requests of its own. The viewer listens on 127.0.0.1 only and its page loads nothing from outside. The only traffic is what you set up: `vg sync` pushes to the Git remote you added, and an agent you connect reads what the hooks and tools return, and may send it to its own service. See the [security model](security.md).

**Can I edit the files by hand?**
Yes. Keep the `<!-- id:… -->` comments, which hold each record's ID and state. A line you add without one gets an ID derived from its text. Search notices the change on the next query. [Store file formats](formats.md) has the grammar.

**Can several agents and the viewer use the store at once?**
Yes. Every change to a file takes a lock and is written atomically, so two writers never interleave, and the viewer refreshes when a file changes.

**What happens if I delete the search index?**
Nothing is lost. `.index.db` is built from the files and is rebuilt by `vg reindex` or the next search.

**Can I keep separate stores?**
Yes. `VERDIGRIS_HOME` chooses the store for everything started from that shell, so a personal and a team store can live side by side. Each can sync to its own remote.

**Why did an old finding stop showing up first?**
Findings lose weight with age, at a rate set by their type: bugs and context fade within weeks, decisions over years. Pin a finding to keep it at full weight. The [age weights](search.md#age-weights) table has the numbers.

**Does the prompt hook slow my agent down?**
Each prompt starts a new `vg` process, which took about 125 to 150 ms, search included, on a benchmark store of 10,000 findings. See [search speed](search.md#speed).

**How long can a finding be?**
Up to 8,000 characters, on one line. Shorter is better: a finding is something someone will search for.

**Which operating systems does it run on?**
Anything with Node.js 22.13 or newer and Git. It is developed and tested on Linux.

**Can I undo a mistake?**
Removal goes to the trash for `retentionDays`, 30 days by default: `vg trash restore ID`. Superseding and retracting can be undone with `vg finding reinstate`. The viewer offers Undo after each change. A store synced with Git keeps every earlier version as well.
