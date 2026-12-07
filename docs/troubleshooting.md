# Troubleshooting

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

**Doctor reports `ids` failing after a sync.** Both machines changed the same finding or task, and sync kept both versions. Open the project's `FINDINGS.md` or `tasks.md`, find the two lines with the ID that sync named, and delete the one you do not want.
