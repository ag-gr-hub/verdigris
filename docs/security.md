# Security model

The store runs with the filesystem permissions of the account that launches Verdigris. Markdown, session summaries, backups and Git history contain plaintext project information. A retraction preserves the original text; publishing store history can disclose it. Choose store permissions and remote access accordingly.

## Local viewer

The server binds to IPv4 loopback. Its startup URL carries a random per-run token in the fragment. The page removes the fragment from the address bar and sends the token in the `X-Verdigris-Token` header on API requests, including the live event stream. Treat the full printed URL as a credential. Restarting the viewer rotates it.

Static assets are public on the listening socket. The API checks the token, the Host header and, for browser writes, the supplied Origin. Writes require JSON and have a 64 KiB request-body limit. Responses use a restrictive content security policy, API responses disable caching, and the UI inserts stored text as text. These checks protect the local web interface; access to the underlying files is governed by the OS.

## Tool and hook clients

MCP uses the client-launched process over standard input and output. Connect trusted clients only: tools can modify the same records you edit from the terminal. Prompt hooks deliberately return matching local text to their host. Review what the store contains before enabling hooks for workspaces that share it.
