# Roadmap

## Available in 0.1

- A local, disposable Chromium browser with a live viewer. The agent uses browser-local input.
- Manual control in the same tab. The agent cannot read the page or send new input through SpareMouse while the human is in control.
- A repeatable offline task, a URL-to-CSV recipe and a stdio MCP server.
- Separate named processes for independent agents, with a private board to watch them together.

## Next decisions

### Native desktop applications

The next backend under consideration is an isolated Linux desktop. The reason to build it is a concrete job the browser cannot finish, such as editing a native spreadsheet while you keep writing in another app. An initial build needs a disposable filesystem, a private display, an explicit import and export path, an off switch and the same two-sided tests. It must keep host input, host folders and the desktop clipboard separate by default. A local browser profile alone cannot provide that boundary.

### More parallel work

The current board observes independent processes. It does not schedule work, start agents or share sign-in state. Before adding a supervisor, measure memory pressure with several live browsers and demonstrate that a stalled worker cannot block takeover in another. Keep account separation explicit.

### Feedback that helps

[Report a real task](https://github.com/wind127/sparemouse/issues/new) with the app, operating system, desired result and the point where you needed to intervene. A small public reproduction is especially useful. Do not include viewer links or private data.
