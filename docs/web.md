# Local web viewer

Start the viewer from a terminal using the same store environment as your other clients:

```sh
vg web --no-open
```

Open the complete URL. Each run chooses a free loopback port unless you set one. Leave the process running; Ctrl+C closes it.

**Projects** lists projects with summaries and record counts. Select a project to narrow the findings view. **Findings** offers text search, type and status filters, and a history toggle. Add a finding, edit its text or type, or select a lifecycle action. Superseding and contradicting require another finding from the same project. Retraction and contradiction ask for a reason.

**Tasks** shows open and completed work. Add a task under a project and mark it done when finished. Changes persist to the same Markdown store used by the terminal.

**Graph** connects projects, findings and terms shared between projects. Search for a node, filter by project, and inspect the selection. Drag the background to pan, scroll to zoom, or use the fit control to see the full layout. Shapes distinguish kinds; the age legend explains the colour scale. Replay the graph over finding dates with the time slider. A capped graph reports truncation.

Files edited outside the viewer trigger live updates. For a connection error, reopen the full URL from the current terminal.

[Security model](security.md) · [Project memory](concepts.md)
