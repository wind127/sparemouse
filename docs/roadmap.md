# Roadmap

## Available in 0.1

- A local, disposable Chromium browser with a live viewer. The agent uses browser-local input.
- Manual control in the same tab. The agent cannot read the page or send new input through SpareMouse while the human is in control.
- A repeatable offline task, a URL-to-CSV recipe and a stdio MCP server.
- Separate named processes for independent agents, with a private board to watch them together.

## Added in 0.2

- A disposable [Linux desktop](desktop.md) with Mousepad, Gnumeric and Galculator in a local container. No host directories or external network are connected.
- Reviewed downloads of saved text and first-sheet values. The active manual operator decides when a file leaves the workspace.
- A board that can show browser and desktop agents together, and a test covering interruption and independent shutdown.
- English and Simplified Chinese viewer controls, including touch scrolling for manual review on a small screen.

## Added in 0.3

- A [team queue](team.md) with 1–4 slots, explicit worker selection, hold, cancellation, live previews and task dependencies.
- An offline two-browser demonstration, a parallel link collector, and text handoffs between opted-in browser or desktop workers.
- [Reproducible two-worker checks](team-evaluation.md) and an [optional local HTTPS proxy](network.md) for networks where a direct connection fails.
- The new desktop image prepares its blank workbook when built. The adapter can still start the previous local image if the new one is missing.

## Next decisions

### Richer documents

The current file boundary is deliberately narrow. Before adding workbook downloads, test whether people can review formulas, hidden sheets and metadata before taking a file out of the desktop. Collect examples of tasks that lose useful information in the current CSV.

### Recovery after interruptions

The queue lives in memory. Test whether operators need an exportable task plan or an opt-in recovery log. Any recovery design needs to distinguish a lost result from a task that never ran. An action that may already have changed a website should require a fresh check before retrying.

### Feedback that helps

[Report a real task](https://github.com/wind127/sparemouse/issues/new) with the app, operating system, desired result and the point where you needed to intervene. A small public reproduction is especially useful. Do not include viewer links or private data.
