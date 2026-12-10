# Web API

`vg web` serves the viewer and a small JSON API on a loopback port. The viewer is its only intended client: the API exists so the page can read and change the store. It is documented here for people who want to script against a running viewer or check what it exposes. For scripts, the [CLI](cli.md) with `--json` is usually simpler, and it does not need a server.

## Reaching it

```sh
vg web --no-open --json
```

The command prints `{"url":…,"port":…}` once it listens. The URL looks like `http://127.0.0.1:PORT/#t=TOKEN`. The token after `#t=` is random for each run.

Every API request must carry:

| Requirement | Detail |
|---|---|
| `X-Verdigris-Token` header | The token from the URL. A token in the query string is refused, so it does not end up in logs or history. Wrong or missing: 401. |
| `Host` header | `127.0.0.1:PORT` or `localhost:PORT`. Anything else: 403, which blocks DNS rebinding. |
| `Origin` header, on writes from a browser | `http://127.0.0.1:PORT` or `http://localhost:PORT`. Anything else: 403. |
| `Content-Type: application/json` | On any request with a body. Otherwise: 415. |
| Body size | Up to 64 KiB, or 8 MiB for `POST /api/projects/import`. Larger: 413. |

This script starts a viewer, reads the port and token from its first line of output, calls two routes and stops it:

```sh runnable
vg project add billing
vg web --no-open --json > web.json &
viewer=$!
stop_viewer() {
  if [ -f "/proc/$viewer/winpid" ]; then
    # Git Bash can launch Node through a shim. Stop its native process tree.
    MSYS2_ARG_CONV_EXCL='*' taskkill.exe /PID "$(cat "/proc/$viewer/winpid")" /T /F >/dev/null
    wait "$viewer" || :
  else
    kill "$viewer"
    wait "$viewer" || [ "$?" -eq 143 ]
  fi
}
trap stop_viewer EXIT
until [ -s web.json ]; do sleep 0.1; done
URL=$(node -p 'JSON.parse(require("fs").readFileSync("web.json","utf8")).url')
PORT=$(node -p 'new URL(process.argv[1]).port' "$URL")
TOKEN=${URL#*#t=}
curl -fsS -X POST -H "X-Verdigris-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"project":"billing","text":"Reconcile invoices after settlement","type":"decision"}' \
  "http://127.0.0.1:$PORT/api/findings"
curl -fsS -H "X-Verdigris-Token: $TOKEN" "http://127.0.0.1:$PORT/api/stats"
```

Responses are JSON with `Cache-Control: no-store`. A success returns the record or result the matching store operation returns, with status 200, or 201 for a creation. A failure returns `{"error": "…"}` with a 4xx or 5xx status and a one-sentence message that never contains a file path. Validation errors are 400, a missing project or record 404, and a name already taken or a store locked by another process 409.

## Routes

The route list is generated from the server's own routing table, so it is complete. Path parts that start with `:` are values: a project name, a finding or task ID, or a trash ID. Encode them with `encodeURIComponent`.

<!-- generated:api-routes -->
| Method | Path | Effect |
|---|---|---|
| GET | `/api/events` | Server-sent events: `data: changed` whenever store files change. |
| GET | `/api/config` | Settings: `{values, keys}`, where `keys` maps each key to its meaning. |
| PATCH | `/api/config` | Change settings. Body: an object of keys; `null` resets a key. All keys are checked before any is written. |
| GET | `/api/findings` | Findings, newest first. Query: `project`, `type`, `status`, `history=1` and `limit` (default 500, at most 5000). With `q`, a search: results carry a `score` and `limit` defaults to 50, at most 200. |
| POST | `/api/findings` | Record a finding. Body: `{project, text, type?, force?, supersedes?, paths?, commit?}`. Its source is `web`. `paths` are relative to the top of the project's repository. Listed findings whose linked files changed since `commit` carry `stale: {commit, changed, deleted}`. The same text as a finding in use is refused with 409 and `duplicate`, its id. A finding that reads the same as one in use is refused with 409 and `similar`, a list of `{id, text, score}`, unless `force` is true or `supersedes` names the finding it replaces. |
| GET | `/api/findings/:project/:id` | One finding with its supersede history and conflicts. |
| PATCH | `/api/findings/:project/:id` | Change text, type or links. Body: `{text?, type?, paths?, commit?}`; `type: null` removes the type and `paths: null` the links. `commit` alone moves the link, `"HEAD"` to the current commit. |
| DELETE | `/api/findings/:project/:id` | Move a finding to the trash. Returns the trash entry. |
| POST | `/api/findings/:project/:id/pin` | Pin, or unpin with `{pinned: false}`. |
| POST | `/api/findings/:project/:id/retract` | Body: `{reason}`. |
| POST | `/api/findings/:project/:id/reinstate` | Make the finding active again. |
| POST | `/api/findings/:project/:id/supersede` | Body: `{byId}`, the newer finding. |
| POST | `/api/findings/:project/:id/contradict` | Body: `{otherId, reason}`. |
| GET | `/api/graph` | Nodes and links for the graph view. |
| POST | `/api/maintain` | Apply retention. Body: `{apply?}`; without `apply: true` it previews. |
| GET | `/api/projects` | Projects with counts and summaries. `?archived=1` lists archived ones. |
| POST | `/api/projects` | Create a project. Body: `{name, summary?}`. 201, or 409 when the name is taken. |
| POST | `/api/projects/import` | Import an export. Body: `{data, as?, merge?}`. Up to 8 MiB. |
| PATCH | `/api/projects/:project` | Change the summary and/or rename. Body: `{summary?, name?}`. |
| DELETE | `/api/projects/:project` | Move the project to the trash. Body: `{confirm}` repeating the name. |
| GET | `/api/projects/:project/export` | The project as an export object. |
| POST | `/api/projects/:project/archive` | Archive the project. |
| POST | `/api/projects/:project/unarchive` | Bring an archived project back. |
| POST | `/api/prune` | Drop trash and ended sessions older than `retentionDays`. |
| GET | `/api/review` | The review queue. `?project=` limits it to one project. |
| POST | `/api/review/:project/:id` | Settle a review. Body: `{decision: "approve"|"reject", reason?}`. |
| GET | `/api/sessions` | Sessions, newest first. `?project=` and `?limit=` (default 100, at most 1000). |
| GET | `/api/stats` | Counts by status, type and age. |
| POST | `/api/suggestions` | Suggest findings for review. Body: `{project, suggestions: [{text, type?}]}`, up to 20. They wait in the review queue and stay out of search until approved. 201 with `{suggested, skipped}`; duplicates of existing findings are skipped. |
| GET | `/api/tasks` | Tasks. `?project=` limits them to one project. |
| POST | `/api/tasks` | Add a task. Body: `{project, text}`. |
| PATCH | `/api/tasks/:project/:id` | Change text and/or done. Body: `{text?, done?}`. |
| DELETE | `/api/tasks/:project/:id` | Move a task to the trash. |
| POST | `/api/tasks/:project/:id/move` | Move a task. Body: `{position}`, counting from 0. |
| POST | `/api/tasks/:project/:id/done` | Complete a task. |
| GET | `/api/trash` | Removed items. |
| DELETE | `/api/trash` | Empty the trash. Returns `{deleted}`. |
| POST | `/api/trash/:id/restore` | Put a removed item back. |
<!-- /generated:api-routes -->

Record shapes are the same as the CLI's `--json` output and the MCP tools' results; see the [CLI reference](cli.md#commands) for examples.

## Live updates

`GET /api/events` keeps the connection open and sends `data: changed` whenever a file in the store changes, from any source: the CLI, an MCP client, a sync or a hand edit. Notifications are grouped over 200 ms. The viewer refetches what it shows when one arrives. A comment line, `: ping`, every 25 seconds keeps proxies from closing the stream.

The server watches the store folder and each folder directly inside it, because the store saves files by renaming a finished temporary file over the old one, and a watch on the file itself would lose it after the first save.

[Security model](security.md) · [Viewer guide](web.md)
