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

## Next decisions

### Richer documents

The current file boundary is deliberately narrow. Before adding workbook downloads, test whether people can review formulas, hidden sheets and metadata before taking a file out of the desktop. Collect examples of tasks that lose useful information in the current CSV.

### More parallel work

The current board observes independent processes. It does not schedule work, start agents or share sign-in state. Before adding a supervisor, measure memory pressure with several live browsers and demonstrate that a stalled worker cannot block takeover in another. Keep account separation explicit.

### Feedback that helps

[Report a real task](https://github.com/wind127/sparemouse/issues/new) with the app, operating system, desired result and the point where you needed to intervene. A small public reproduction is especially useful. Do not include viewer links or private data.
