# Local web viewer

Start the viewer from a terminal using the same store environment as your other clients:

```sh
vg web --no-open
```

Open the complete URL, including the part after `#`. `vg open` does the same and opens your browser. Each run chooses a free loopback port unless you pass `--port N`. Leave the process running; Ctrl+C closes it. With `--json` the command prints `{"url":…,"port":…}`.

![Projects view with five projects, review and pin counts](screenshots/projects.png)

## Views

**Projects** shows a card per project with its summary, counts, task progress and a strip coloured by finding age. Cards flag findings waiting for review and pinned truths. Select a card to open its findings. The settings button on a card opens the project dialog, where you can:

- edit the summary,
- rename the project,
- export it as JSON or archive it,
- delete it, which moves it to the trash and needs the project name typed first.

**New project** in the top bar creates one.

**Findings** lists findings newest first with text search, a project selector, type chips, status filters and a history switch. Each row's menu edits the text or type, pins or unpins, supersedes, contradicts, retracts, reinstates or removes the finding. Superseding and contradicting ask for another finding from the same project; retraction and contradiction ask for a reason. Select the text of a row to open its drawer: the full text, its project, date and ID, the supersede chain in both directions, and any findings it conflicts with.

Tick the box at the start of rows to select several, or the box above the list to select every visible row. A bar appears with **Pin**, **Unpin**, **Set type**, **Retract** and **Remove** for the selection.

![Findings with three rows selected and the bulk action bar](screenshots/findings.png)

**Review** lists findings agents suggested, findings recorded below the confidence threshold, flagged findings, findings whose linked files changed in a later commit, and active conflicts, with the reason for each. **Approve** keeps a finding; for a conflict, the approved side wins and its opponents are superseded. **Reject** retracts it with an optional reason. The count beside Review in the navigation shows how many are waiting.

![Review queue with suggestions from a session, a low-confidence finding and a conflict, each with Approve and Reject](screenshots/review.png)

**Tasks** is a board with an Open and a Done column per project. Add a task with the bar at the top. Drag a card to reorder it or to move it between columns. Each card also has edit and remove buttons.

![Task board for one project with an Open and a Done column](screenshots/tasks.png)

**Graph** connects projects, findings and terms shared between projects. Search for a node, filter by project, and inspect the selection. Drag the background to pan, scroll to zoom, or use the fit control to see the full layout. A capped graph reports truncation.

- Each project is a hub sized by its findings. Its ring is split by finding type, its core shows the average age and the count, and a copper dot marks findings waiting in review. Related projects sit closer together, and the layout turns to fit a wide or a tall screen.
- Findings circle their project; shape is the type, a ring marks a pinned finding, and a hollow mark a superseded or retracted one. Terms shared across projects are joined to them by faint curves that light up when you hover or select either end. The rest of the graph dims while something is in focus.
- Colour is age, from copper when new to verdigris. The scale is the store's own: it runs from the first finding to today, or over three weeks for a younger store, and the legend under Age gives the dates. The same finding can look newer in a store with years of history than in one with weeks.
- The time slider replays the graph over finding dates. Findings fade and grow in as the date passes them, colours drift as they age, and arrivals during playback get a short pulse. The slider names the date for screen readers, and the end of the replay reads Today.

With **Ambient motion** on (Store view, on by default), the graph moves a little at rest: projects drift by a pixel, hub glows breathe, light travels along the links of what is in focus, and the newest findings shimmer copper. It runs at a low frame rate, slows after ten seconds without input and stops after a minute; it pauses when the tab is hidden or the graph is off screen. Reduced motion in the system turns ambient motion and every graph transition off, so the replay steps a month at a time. Adding `?still` to the viewer's address does the same for ambient motion and entrances only, for screenshots and tests.

![Graph of five projects, their findings and shared terms](screenshots/graph.png)

**Store** shows store-wide counts and holds the actions that affect the whole store:

- the theme,
- the settings from `config.json`, each with its meaning and a reset button,
- importing a project export, as a new name or merged into an existing project,
- archived projects with an Unarchive button,
- the trash, with Restore per item, **Tidy up**, which previews the retention settings and applies them on a second press, and **Empty trash**,
- recent sessions with their handoff summaries.

## Command palette

Press Ctrl+K (Cmd+K on a Mac), or use **Commands** at the foot of the navigation. Type to filter:

- views and actions,
- the theme options,
- settings for each project.

Typing at least two letters also searches findings. Arrow keys move, Enter runs, Escape closes. When nothing matches, Enter searches findings for what you typed.

![Command palette searching findings](screenshots/palette.png)

## Undo

Removing a finding or task, pinning, completing, editing, retracting in bulk and similar changes show a toast with **Undo**. Ctrl+Z (Cmd+Z) does the same while the toast is showing and no field has focus. Removals go to the trash, so they can also be restored from the Store view later.

## Keyboard

| Key | Where | Effect |
|---|---|---|
| Ctrl+K, Cmd+K | Anywhere | Open the command palette |
| `/` | Anywhere | Search findings |
| `n` | Projects, Findings | New finding |
| Escape | Findings search | Clear the search |
| Ctrl+Z, Cmd+Z | After a change | Undo it |
| Up, Down | Task board | Move between cards |
| Alt+Up, Alt+Down | Task card | Move the task within its column |
| Alt+Right, Alt+Left | Task card | Complete or reopen the task |
| Enter, Delete | Task card | Edit or remove the task |
| Arrow keys | Graph | Move the selection to the nearest node in that direction |
| Enter, Escape | Graph | Open the selected node, or clear the selection |
| `+`, `-`, `0` | Graph | Zoom in, zoom out, fit |
| Arrow keys, Home, Escape | Row menu | Move, jump to the first item, close |

Every control has a visible focus ring and an accessible name. Filter chips and segmented controls are radio groups that follow the arrow keys.

## Display

The theme follows the system unless you choose Light or Dark in the Store view, the palette or the button at the foot of the navigation. The choice is kept in the browser. Printing always uses the light theme and leaves out navigation, toolbars and buttons, so a printed findings list or task board reads as plain text. With reduced motion set in the system, animations and transitions are off. Below 760px the navigation moves to the bottom of the screen. Each view works down to 360px wide.

## Live updates

Changes made from the terminal, an MCP client or by hand in the Markdown files appear without reloading. The dot beside **Live** shows whether the update stream is connected. A settings field you are editing is left alone until you save it. For a connection error, reopen the full URL from the current terminal.

[Security model](security.md) · [Project memory](concepts.md)
