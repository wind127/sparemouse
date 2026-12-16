# Why a spare mouse?

Research cut on 16 December 2026. These are product decisions based on public issue reports and first-party documentation. No competitor was benchmarked and there is no estimate of market size.

## The first minute

An engineer is writing the next change while an agent checks the previous one in a local web app. One misplaced Enter can submit the wrong thing. A researcher is drafting a comparison while a helper visits a list of links. They want the resulting rows and a way to correct a field without restarting.

| Evidence | What it changes in this project |
| --- | --- |
| [Freefall #747](https://github.com/walidboulanouar/freefall/issues/747) reports Windows UI Automation moving foreground focus, even for some value changes. [#863](https://github.com/walidboulanouar/freefall/issues/863) reports detection of a Notepad window followed by refused input. The latter report alone cannot establish a root cause. | Use a fresh headless browser and browser-local input. Leave native desktop apps out of the first release. |
| [Playwright #42343](https://github.com/microsoft/playwright/issues/42343) describes an extension connection taking focus and a related first-click problem. [T3 Code #5792](https://github.com/pingdotgg/t3code/issues/5792) describes an interrupted draft in a different thread. | Exercise the first click, text entry and final result while a separate editor is receiving keystrokes. Measure both sides of the interaction. |
| [Browser Use #221](https://github.com/browser-use/browser-use/issues/221) asks to step into a paused session. [#4798](https://github.com/browser-use/browser-use/issues/4798) describes a timeout during a human intervention. | Keep the page alive, finish the help request immediately, let the human decide when to return control. A fresh observation tells the agent what changed. |

The reports are historical observations on particular versions and configurations. They do not establish that a current release still has a given defect.

## What already exists

| Project | What to learn from it |
| --- | --- |
| [Microsoft Playwright CLI](https://github.com/microsoft/playwright-cli) | A session dashboard and an interactive viewport are already useful developer tools. |
| [Vercel agent-browser](https://agent-browser.dev/streaming) | Live frames and remote input are existing primitives. |
| [open-browser](https://github.com/seekskyworld/open-browser) | Local Chromium, handoff, parallel tabs and MCP already coexist. A persistent profile is useful for signed-in work. |
| [Ridealong](https://github.com/Christian-Gennari/ridealong) | An MCP viewer can bridge an agent and a person in a Docker environment. |
| [Browserbase](https://docs.browserbase.com/platform/browser/observability/session-live-view) | Hosted live views suit teams that want managed infrastructure. |
| [Qubicl](https://github.com/EldanRing/qubicl#watch-and-take-over) | A whole Linux computer with input handoff is viable for desktop apps. It entails a different installation and isolation model. |

## Decision

Focus on the person who already has a coding agent or a list of links and wants to keep typing. Offer a local, disposable browser with a visible pointer, explicit control transfer and a repeatable two-sided test. Let a first-time visitor experience the tradeoff without giving a project their account, browser profile or API key. A second visitor should be able to do useful work with their own links or agent.

Start with one page per process. Default to an offline fixture, explicitly choose real sites and discard browser state on exit. One person can supervise several processes from the local board. In 0.2 the [optional desktop](desktop.md) adds a private display and clipboard for native tasks. A reviewable checklist and spreadsheet are the first two tasks, with [separate tests](evaluation.md#linux-desktop) for file accuracy and control.

## What would change this direction?

Watch first-time users run the example without help, connect an agent, recover from a stale action and describe what is shared. Ask whether they would repeat a real task tomorrow. If handoffs rarely happen, spend the next release on reliable setup and output quality. If desktop users regularly lose formatting in CSV exports, test a richer export with explicit review. No tracking is built into the product. GitHub stars cannot answer these questions.
