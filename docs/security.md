# Security model

The store runs with the filesystem permissions of the account that launches Verdigris. Markdown, session summaries, backups and Git history contain plaintext project information. A retraction preserves the original text. Publishing store history can disclose it. Choose store permissions and remote access accordingly.

## Removal and recovery

Removing a finding or task, or deleting a project, moves the record to `.trash/` inside the store. The text stays on disk until pruning drops it after the retention window or you empty the trash. Trash is excluded from Git sync, but earlier commits of the store still hold whatever was synced before. Archived projects keep all their files. To remove sensitive text for good, empty the trash and rewrite or replace the store's Git history.

Deleting a project needs its name repeated: typed in the viewer, passed as `confirm` over MCP, or given at a prompt or with `--yes` on the CLI. Emptying a nonempty trash also asks first. Imports are checked for the export format, project name and record shapes before anything is written.

## Error messages

Messages from the CLI, MCP tools and the web API replace file paths with `[path]`, so a pasted error does not reveal your directory layout. With `--json`, CLI errors are a JSON object on standard error.

## Local viewer

The server binds to IPv4 loopback. Its startup URL carries a random per-run token in the fragment. The page removes the fragment from the address bar and sends the token in the `X-Verdigris-Token` header on API requests, including the live event stream. Treat the full printed URL as a credential. Restarting the viewer rotates it.

Static assets are public on the listening socket. The API checks the token, the Host header and, for browser writes, the supplied Origin. Writes require JSON. Most writes have a 64 KiB request-body limit. The project import endpoint accepts up to 8 MiB. Responses use a restrictive content security policy that allows only the viewer's own scripts, styles and images, with no inline code and no framing. The viewer loads nothing from the network beyond its own server. API responses disable caching, and the UI inserts stored text as text. The only thing the page keeps in the browser is the theme choice. These checks protect the local web interface. Access to the underlying files is governed by the OS.

## Tool and hook clients

MCP uses the client-launched process over standard input and output. Connect trusted clients only: tools can modify the same records you edit from the terminal. Prompt hooks deliberately return matching local text to their host. Review what the store contains before enabling hooks for workspaces that share it.
