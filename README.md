# <img src="web/mark.svg" width="37" alt=""> SpareMouse

**One computer. Two cursors. You and AI, working together.**

Give your AI a browser or Linux desktop of its own. Keep typing in your editor while it tests a form, compares tools or fills a spreadsheet. Watch live, step in to fix a field and hand the same workspace back.

**[Download for Windows](https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0-windows-x64.zip)** · [Run with Node](#try-it) · [Connect an agent](#connect-an-agent) · [Test results](docs/evaluation.md) · [简体中文](README.zh-CN.md)

![Two pointers working at once. The left editor receives code as the right browser filters a catalog, completes three rows and offers a CSV.](docs/assets/demo.gif)

*Recorded in the app with automated typing on the left and the accelerated offline recipe on the right. [Watch the MP4](https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.mp4) or [see a real MCP handoff](docs/evaluation.md#a-separate-agent-walkthrough).*

## Try it

**Windows x64** · Extract the [portable ZIP](https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0-windows-x64.zip) and double-click **Start SpareMouse.cmd**. Node is included. [Windows instructions](docs/windows.md)

**With Node.js 22.13+** · Use a machine with Chrome, Edge or Playwright Chromium.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz
```

Open the private link printed in your terminal. Click **Start demo** and type in the left editor. A separate Chromium process filters the catalog, enters notes and verifies three rows. Take over mid-task or let it finish and download the CSV. The example runs locally without Docker, a login or a model key. [First-run checklist and troubleshooting](docs/launch.md)

## What would you put on the other side?

| When you're… | Give the other cursor a job | What you get |
| --- | --- | --- |
| Writing code | Ask your coding agent to test a form on your local development server. | A live view of each interaction while you keep editing. |
| Comparing sources | Open **Link sheet** and paste up to 20 trusted URLs, one per line. | A CSV with source and final URLs, titles, first headings, descriptions and failures. |
| Reviewing a draft | Let an agent fill a test form. Hit **Take over** to correct a value. | The same tab, with your correction and an optional handback note. |
| Preparing a release | Ask your agent to draft a checklist in Mousepad or fill a Gnumeric spreadsheet on the [offline Linux desktop](docs/desktop.md). | Review and download the saved text or CSV before the session ends. |
| Running two agents | Give each MCP process a name and open the [workspace board](docs/mcp.md#watch-several-agents). | Independent previews. Pause one while the other keeps working. |

The demo and link sheet are fixed recipes. **Your MCP client supplies the AI.** Each browser has a temporary profile, separate from your everyday tabs and logins. Only the optional Linux desktop requires Docker.

## Connect an agent

For a first run with Codex, register the server against the offline sample site.

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz mcp --name Review
```

In a new session, try this prompt.

> Use SpareMouse to inspect the catalog. Select Code, add two tools for less than $20 total and write a use case for each. Ask me to review the result before continuing.

To see the agent's workspace, run this in **your own terminal** and open the private link.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz watch
```

For a real site, append `--allow http://localhost:3000` to the **server command** and replace that example with your app's exact origin. Repeat `--allow` for required resource origins. The first explicit origin replaces the offline sample. [Codex, Claude Desktop and tool reference](docs/mcp.md)

## What happens when you take over?

1. **Pause** blocks new agent reads and actions. SpareMouse cancels pending MCP work and waits for the active call to settle.
2. **Take over** lets you click, scroll and type in the streamed page. The left scratchpad stays local to your viewer.
3. **Hand back** restores access. The agent must inspect the page again. A command from before the handoff is rejected.

Website scripts and desktop apps can continue while paused. A request already sent cannot be recalled. Keep viewer links private. Browser mode shares the host network and supports one tab per process, with no popups or persistent sign-in. [Security and privacy](SECURITY.md)

## Two agents, two workspaces

Run `board` in your own terminal to see your MCP sessions together. Open a preview to take over. The board hides that preview during manual control.

![Two local sessions on the board. Design research is running while QA waits for review.](docs/assets/board.png)

For native apps, [build the optional Linux image](docs/desktop.md) and use `mcp --desktop`. The container has a private display and clipboard, no external network and no shared host folders. Save and download your work before disconnecting.

## Does typing actually keep working?

We tested both sides together on Windows. Across **10 runs** on 0.2.0, a separate test browser received **3,070 synthetic characters** with zero editor blur events. The task browser verified all **30 rows**. A deliberate focus change failed the check as expected. The [method and raw results](docs/evaluation.md) explain what the test can detect and where it falls short.

## Run from source

```sh
git clone https://github.com/wind127/sparemouse.git
cd sparemouse
npm ci
npm run browser:install
npm run doctor
npm start
```

Skip the browser install if a supported browser is already available. Stop the local service with Ctrl+C. To run the checks, use `npm test` and `npm run eval`. [Development guide](CONTRIBUTING.md)

[Why we built it](docs/research.md) · [Design decisions](docs/design.md) · [Roadmap](docs/roadmap.md) · [MIT license](LICENSE)
