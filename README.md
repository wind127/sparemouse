# <img src="web/mark.svg" width="37" alt=""> SpareMouse

**Give your AI its own browser. Keep your mouse.**

Keep typing in your editor while an agent tests your app, compares tools or fills a web form. Watch it work, take over to fix a field, then hand the same page back.

**[Download for Windows](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0-windows-x64.zip)** · [Run with Node](#try-it) · [Connect an agent](#connect-an-agent) · [Test results](docs/evaluation.md) · [简体中文](README.zh-CN.md)

![Two pointers working at once. The left editor receives code as the right browser filters a catalog, completes three rows and offers a CSV.](docs/assets/demo.gif)

*Recorded in the app with automated typing on the left and the accelerated offline recipe on the right. [Watch the MP4](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.mp4) or [see a real MCP handoff](docs/evaluation.md#a-separate-agent-walkthrough).*

## Try it

**Windows x64** · Extract the [portable ZIP](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0-windows-x64.zip) and double-click **Start SpareMouse.cmd**. Node is included. [Windows instructions](docs/windows.md)

**With Node.js 22.13+** · Use a machine with Chrome, Edge or Playwright Chromium.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz
```

Open the private link printed in your terminal. Click **Start demo** and type in the left editor. A separate Chromium process filters the catalog, enters notes and verifies three rows. Take over mid-task or let it finish and download the CSV. The example runs locally without Docker, a login or a model key. [First-run checklist and troubleshooting](docs/launch.md)

## What would you put on the other side?

| When you're… | Give the other browser a job | What you get |
| --- | --- | --- |
| Writing code | Ask your coding agent to test a form on your local development server. | A live view of each interaction while you keep editing. |
| Comparing sources | Open **Link sheet** and paste up to 20 trusted URLs, one per line. | A CSV with source and final URLs, titles, first headings, descriptions and failures. |
| Reviewing a draft | Let an agent fill a test form. Hit **Take over** to correct a value. | The same tab, with your correction and an optional handback note. |
| Running two agents | Give each MCP process a name and open the [workspace board](docs/mcp.md#watch-several-agents). | Separate browser profiles. Pausing one leaves the other running. |

The demo and link sheet are fixed recipes. **Your MCP client supplies the AI.** The browser starts with a temporary profile, so your everyday tabs and logins stay separate.

## Connect an agent

For a first run with Codex, register the server against the offline sample site.

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz mcp --name Review
```

In a new session, try this prompt.

> Use SpareMouse to inspect the catalog. Select Code, add two tools for less than $20 total and write a use case for each. Ask me to review the result before continuing.

To see the agent's workspace, run this in **your own terminal** and open the private link.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz watch
```

For a real site, append `--allow http://localhost:3000` to the **server command** and replace that example with your app's exact origin. Repeat `--allow` for required resource origins. The first explicit origin replaces the offline sample. [Codex, Claude Desktop and tool reference](docs/mcp.md)

## What happens when you take over?

1. **Pause** blocks new agent reads and actions. SpareMouse cancels pending MCP work and waits for the active call to settle.
2. **Take over** lets you click, scroll and type in the streamed page. The left scratchpad stays local to your viewer.
3. **Hand back** restores access. The agent must inspect the page again. A command from before the handoff is rejected.

Website scripts can continue while paused. A request already sent cannot be recalled. Keep viewer links private and use trusted sites. The browser shares the host network. This release supports a single browser tab per process. Native desktop apps, popups, file transfers and persistent profiles are outside its scope. [Security and privacy](SECURITY.md)

## Does typing actually keep working?

We tested both sides together on Windows. Across **10 runs**, a separate test browser received **3,078 synthetic characters** with zero editor blur events. The task browser verified all **30 rows**. A deliberate focus change failed the check as expected. The [method and raw results](docs/evaluation.md) explain what the test can detect and where it falls short.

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
