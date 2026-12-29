# <img src="web/mark.svg" width="38" alt=""> SpareMouse

**[Install with one prompt](#install-with-one-prompt)**　·　[Windows x64](https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1-windows-x64.zip)　·　[Connect your AI](#connect-your-ai)　·　**English**　·　[简体中文](README.zh-CN.md)

**One computer. Two cursors. Keep coding while your AI tests the form.**

Run browser automation through MCP in a separate browser while you keep typing. If the agent fills in the wrong field, take over that tab, fix it and hand it back. The agent must read the updated page before continuing.

[![Two cursors at work. Code appears on the left as a separate browser on the right enters three notes and prepares a CSV.](docs/assets/hero.gif)](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.mp4)

*Recorded in SpareMouse with simulated typing and an accelerated offline script. [Watch the video](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.mp4) · [See two real Codex agents](#two-agents-one-budget)*

## Install with one prompt

Copy this line into a local coding assistant that can run commands. [Read the install steps](INSTALL.md)

```text
Install and open the demo via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

**Before you start**, make sure you have Edge, Chrome or the full Playwright Chromium browser on your desktop. The demo needs no API key, account or Docker.

**Do it yourself** · On Windows 11 x64, extract the [0.4.1 portable ZIP](https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1-windows-x64.zip) and double-click **Start SpareMouse.cmd**. Node is included. With Node.js 22.13+ on Windows, macOS or Linux, run SpareMouse 0.4.2 from npm.

```sh
npx -y sparemouse@0.4.2 --open
```

Click **Start demo** and type something on the left. While the other cursor fills the table, try **Take over** → edit a note → **Hand back**. Before closing the window, download the CSV and check that it contains three rows and your edit.

[More setup prompts](docs/prompts.md) · [Windows help](docs/windows.md) · [Browser or display missing?](docs/launch.md#troubleshooting)

**[Windows Direct](docs/windows-native.md)** · Share one window, with separate permissions for input and images. SpareMouse calls Cua Driver directly and never repeats an unconfirmed click automatically. Check the result first. Apps can still take focus. Available from source.

![privacy](https://img.shields.io/badge/privacy-local--first-007f72?style=flat-square) ![Node.js 22.13+ and MCP](https://img.shields.io/badge/stack-Node.js%2022.13%2B%20%7C%20MCP-3265bc?style=flat-square) [![Windows ZIP 0.4.1](https://img.shields.io/badge/Windows%20ZIP-v0.4.1-2b7a4b?style=flat-square)](https://github.com/wind127/sparemouse/releases/tag/v0.4.1) [![license](https://img.shields.io/badge/license-MIT-536579?style=flat-square)](LICENSE) [![Linux desktop](https://github.com/wind127/sparemouse/actions/workflows/desktop.yml/badge.svg)](https://github.com/wind127/sparemouse/actions/workflows/desktop.yml)

## Who is it for?

| If you… | What gets in the way | What to try |
| --- | --- | --- |
| Write code or test web apps | An agent needs your mouse just as you start typing. | [Give it a separate browser](docs/mcp.md#choose-the-browsers-scope) for your dev server. Correct a field without restarting the test. |
| Compare sources | Copying titles from 20 tabs is tedious. It's easy to miss a broken link. | [Paste up to 20 URLs](docs/team.md#collect-real-sources). Export one ordered CSV, including failed pages. |
| Run several agents | They can overwrite each other's work or share a login. | [Use a separate worker per agent](docs/team.md#give-an-agent-a-task). Pass a chosen result to the next task. |
| Review notes and spreadsheets | You want to check the draft in the app before keeping it. | [Open an offline Linux desktop](docs/desktop.md), edit a Gnumeric cell and export the recalculated sheet. |
| Review a Windows draft | You want the agent to read a draft before you let it edit. | [Share one window](docs/windows-native.md#authorize-and-supervise) with input and images off. Reconnect to change permissions. Experimental, from source. |

## Two agents, one budget

**Could two agents find the tools we needed and stay under $25?** Two Codex sessions each drove their own Edge browser. Scout found a mockup tool. Editor found a snippet manager and received Scout's quote as text. The browser sessions kept separate shortlists.

| Scout · $12 for mockups | Editor · $10 for snippets |
| --- | --- |
| ![Scout added Stacklet and wrote a design note.](docs/assets/budget-scout.jpg) | ![Editor kept Snippet in its own list and wrote the combined cost and balance in the note.](docs/assets/budget-editor.jpg) |

**$22 total · $3 left.** Editor wrote both figures in the note. All three submissions matched the actual fields. [See the tool calls and readbacks](docs/team-evaluation.md#the-25-budget-test) from this single run on the offline catalog.

## Connect your AI

Your [MCP client](docs/mcp.md) supplies the model. **Already have the Codex CLI?** This prompt registers a browser for the offline catalog and opens the workspace board.

```text
Set up Codex MCP via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

Start a new Codex session. Try this task.

> Use SpareMouse to add two Code tools for less than $20 total. Fill in a use case for each. Ask me to review before you finish.

[![The agent has paused after filling two notes. The operator can take over the same form.](docs/assets/handoff.png)](docs/mcp.md#watch-and-take-over)

<details>
<summary>Connect Codex manually or use Claude Desktop</summary>

With Node.js 22.13+, register the offline browser once.

```sh
codex mcp add sparemouse -- npx -y sparemouse@0.4.2 mcp --name Review
```

After the client starts the server, open the workspace board in another terminal.

```sh
npx -y sparemouse@0.4.2 board --open
```

For your own app, add an exact trusted origin such as `--allow http://localhost:3000` to the server command. The first explicit origin replaces the offline catalog. [More clients and permissions](docs/mcp.md) · [Claude Desktop configuration](docs/mcp.md#claude-desktop)

</details>

## Two browsers, one shortlist

Double-click **Start Team.cmd** or use [the team setup prompt](docs/prompts.md#team). Select **Try parallel demo**, pause one browser and watch the other finish. Resume to merge five rows, sorted by price, for **$45/month**.

[![Two separate browser tasks collect design and development tools. The queue merges their results.](docs/assets/team.gif)](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-team.mp4)

*Accelerated scripted demo. [Watch the video](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-team.mp4) · [Schedule 1–4 tasks at once](docs/team.md)*

## Does typing really keep working?

In [10 browser trials with version 0.4.0 on one PC](docs/evaluation.md#browser-measurements), the editor received **2,778 simulated characters without losing focus** while the task browser completed 30 rows. After each handback, the test tried to replay an action from before takeover. SpareMouse blocked all 10 attempts.

The [0.4.0 browser tests](docs/evaluation.md#browser-measurements) checked both sides of the handoff on one Windows PC. These measurements cover separate browsers. Native Windows apps can behave differently.

| What was running | Result across 10 trials |
| --- | --- |
| Simulated typing in the viewer while a second browser filled a table | The editor received **2,778 of 2,778 characters** with **zero blur events**. The task browser completed all 30 rows. |
| An agent attempting to inspect, capture or write during takeover | SpareMouse blocked all 30 requests. |
| An agent trying an old action after handback | SpareMouse rejected all 10 stale actions. |

**Know the limits.** Each browser has a temporary profile, one tab and access to the host network. Pause stops new agent actions. Page scripts can keep running. Save files before closing the main window. Keep private viewer links to yourself. Only the optional Linux desktop requires Docker.

[Install from source](INSTALL.md#source) · [Evaluation](docs/evaluation.md) · [Security](SECURITY.md) · [Research](docs/research.md) · [Design](docs/design.md) · [Roadmap](docs/roadmap.md) · [Contribute](CONTRIBUTING.md) · [MIT](LICENSE)
