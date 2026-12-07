# Capability matrix

Every store action and where it can be reached. CLI commands are shown without the
`vg` prefix; every CLI command accepts `--json`. Web API paths are relative to `/api/`.
"UI" names the view or control in the web viewer. A dash means the action is left
out on purpose, with the reason in the notes below.

## Projects

| Capability | CLI | MCP tool | Web API | Web UI |
|---|---|---|---|---|
| List projects | `projects` | `list_projects` | `GET projects` | Projects view |
| List archived projects | `projects --archived` | `list_projects {archived}` | `GET projects?archived=1` | Store view, Archived projects |
| Create project with summary | `project add NAME [SUMMARY]` | `add_project` | `POST projects` | New project dialog, palette |
| Show project | `project show NAME` | `get_project_summary` | `GET projects` | Project card |
| Edit summary | `project summary NAME [TEXT\|-]` | `set_project_summary` | `PATCH projects/:p {summary}` | Project settings dialog |
| Rename | `project rename NAME NEW` | `rename_project` | `PATCH projects/:p {name}` | Project settings dialog |
| Archive / unarchive | `project archive\|unarchive NAME` | `archive_project`, `unarchive_project` | `POST projects/:p/archive\|unarchive` | Project settings, Store view |
| Delete (to trash, confirmed) | `project delete NAME` (`--yes`, or a prompt on a terminal) | `delete_project {confirm}` | `DELETE projects/:p {confirm}` | Project settings, type the name |
| Export JSON | `project export NAME [--out FILE]` | `export_project` | `GET projects/:p/export` | Project settings, Export JSON |
| Import JSON | `project import FILE\|- [--as NAME] [--merge]` | `import_project` | `POST projects/import` | Store view, Import a project |

## Findings

| Capability | CLI | MCP tool | Web API | Web UI |
|---|---|---|---|---|
| Add (type, source, confidence) | `add-finding` | `add_finding` | `POST findings` | New finding dialog |
| List and filter | `findings PROJECT [--status --type --pinned --history]` | `get_findings` | `GET findings` | Findings view filters |
| Search | `search [--type --status --limit --history]` | `search_knowledge` | `GET findings?q=` | Findings search, palette |
| Show with history and conflicts | `finding show PROJECT ID` | `get_finding` | `GET findings/:p/:id` | Finding drawer |
| Edit text and type | `finding edit PROJECT ID [--text] [--type TYPE\|none]` | `edit_finding` | `PATCH findings/:p/:id` | Row menu, Edit; bulk Set type |
| Pin and unpin | `finding pin\|unpin PROJECT ID` | `pin_finding` | `POST findings/:p/:id/pin` | Row menu, drawer, bulk Pin/Unpin |
| Supersede | `supersede` | `supersede_finding` | `POST .../supersede` | Row menu, drawer |
| Retract | `retract` | `retract_finding` | `POST .../retract` | Row menu, drawer, bulk Retract |
| Contradict | `contradict` | `contradict_finding` | `POST .../contradict` | Row menu |
| Reinstate | `finding reinstate PROJECT ID` | `reinstate_finding` | `POST .../reinstate` | Row menu, drawer |
| Remove (to trash) | `finding remove PROJECT ID` | `remove_finding` | `DELETE findings/:p/:id` | Row menu, drawer, bulk Remove, undo |
| Review queue | `review [PROJECT]` | `review_queue` | `GET review` | Review view, nav count |
| Approve or reject | `review approve\|reject PROJECT ID [REASON]` | `review_finding` | `POST review/:p/:id` | Review view, drawer |

## Tasks

| Capability | CLI | MCP tool | Web API | Web UI |
|---|---|---|---|---|
| List | `tasks list` | `get_tasks` | `GET tasks` | Task board |
| Add | `tasks add` | `add_task` | `POST tasks` | Task bar, palette |
| Complete | `tasks done` | `complete_task` | `POST tasks/:p/:id/done` | Checkbox, drag to Done, Alt+Right |
| Reopen | `tasks reopen` | `edit_task {done:false}` | `PATCH tasks/:p/:id {done}` | Checkbox, drag to Open, Alt+Left |
| Edit text | `tasks edit` | `edit_task {text}` | `PATCH tasks/:p/:id {text}` | Edit button, Enter |
| Reorder | `tasks move PROJECT ID POSITION` (from 1) | `move_task` (from 0) | `POST tasks/:p/:id/move` | Drag and drop, Alt+Up/Down |
| Remove (to trash) | `tasks remove` | `remove_task` | `DELETE tasks/:p/:id` | Remove button, Delete key, undo |

## Sessions, store and tooling

| Capability | CLI | MCP tool | Web API | Web UI |
|---|---|---|---|---|
| Start / end session | `session start\|end` | `session_start`, `session_end` | - | - |
| List sessions | `session list` | `list_sessions` | `GET sessions` | Store view, Recent sessions |
| Stats | `stats` | `store_stats` | `GET stats` | Store view, Overview |
| Status overview | `status` | - | - | Rail live indicator |
| Read config | `config [get KEY]` | `get_config` | `GET config` | Store view, Settings |
| Set / reset config | `config set KEY VALUE`, `config unset KEY` | - | `PATCH config` | Store view, Settings, Reset |
| List trash | `trash` | `list_trash` | `GET trash` | Store view, Trash |
| Restore from trash | `trash restore ID` | `restore_trash` | `POST trash/:id/restore` | Store view, undo toast |
| Empty trash | `trash empty` | - | `DELETE trash` | Store view, confirmed |
| Prune past retention | `prune` | - | `POST prune` | Store view, Clear old items |
| Graph | - | - | `GET graph` | Graph view |
| Open viewer | `open`, `web` | - | - | - |
| Sync, reindex, doctor | `sync`, `reindex`, `doctor` | - | - | - |
| Shell completions | `completion bash\|zsh\|fish` | - | - | - |
| Theme | - | - | - | Store view, rail toggle, palette |
| Command palette | - | - | - | Ctrl+K or Cmd+K |

## Settings in config.json

| Key | Default | Meaning |
|---|---|---|
| `retentionDays` | 30 | Days removed items stay in the trash and ended sessions are kept |
| `reviewBelow` | 0.5 | Findings recorded with a lower confidence go to the review queue |
| `hook.scoreFloor` | 0.05 | Lowest search score the prompt hook injects |
| `hook.maxResults` | 4 | Most findings the prompt hook injects at once |
| `keywords.stop` | `[]` | Extra words the prompt hook never searches for |
| `keywords.minLength` | 3 | Shortest prompt word the hook searches for |

## Exit codes and errors

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Failure (permissions, missing file, anything unexpected) |
| 2 | Usage: unknown command or option |
| 3 | Not found: project, finding, task or trash item |
| 4 | Invalid input |
| 5 | Conflict, or the store is busy with another writer |

The web API answers 404, 400 and 409 for the same cases. Messages from every surface
replace file paths with `[path]`.

## Left out on purpose

- Session start and end belong to agents and hooks, so the viewer only lists sessions.
- Config changes, emptying the trash and pruning are not MCP tools: they change the
  whole store and stay with the person running it. Agents can read the config.
- Sync, reindex and doctor touch git and the index on disk and stay on the CLI.
- The graph is a picture, so it has no CLI or MCP form; `stats` and `findings` cover
  the same data as text.
