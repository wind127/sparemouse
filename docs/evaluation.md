# Can you keep typing?

The question has two parts. Did the editor receive exactly what was typed? Did the browser finish its task? A browser that does nothing would score perfectly on the first question.

See also [two-worker coordination, desktop handoffs and memory use](team-evaluation.md) and [direct and proxied Edge navigation](network.md#a-windows-example). The checks below exercise the original typing and takeover experience.

## Browser measurements

**10 of 10 paired trials passed in each run of the suite.** Windows x64, Node 22.17.1, Playwright Chromium 160.0.8195.19, Chromium sandbox enabled, 16 December 2026. These are observations on one computer. Each column links to the individual trials and the deliberate failure check.

| During ten trials | [0.4.0](results/browser-0.4.0.json) | [0.3.0](results/browser-0.3.0.json) | [0.2.0](results/browser-0.2.0.json) | [0.1.0](results/full-eval.json) |
| --- | ---: | ---: | ---: | ---: |
| Synthetic characters received in the editor, exact match | 2,778 / 2,778 | 2,963 / 2,963 | 3,070 / 3,070 | 3,078 / 3,078 |
| Editor blur events | 0 | 0 | 0 | 0 |
| Remote browser clicks reported by the driver | 80 | 80 | 80 | 80 |
| Verified rows across 10 independently created sheets | 30 / 30 | 30 / 30 | 30 / 30 | 30 / 30 |
| Viewer image load events during typing | 625 | 630 | 630 | 626 |
| Median time from typing start to completion | 20.05 s | 19.49 s | 19.29 s | 19.33 s |
| Median pause acknowledgement during a pending MCP action | 13 ms | 9.5 ms | 10 ms | 8 ms |
| Slowest pause acknowledgement | 63 ms | 70 ms | 47 ms | 48 ms |
| Median transfer from paused to human control | 5.5 ms | 5 ms | 4.5 ms | 4 ms |
| Blocked reads, screenshots and writes while held | 30 / 30 | 30 / 30 | 30 / 30 | 30 / 30 |
| Rejected pre-handoff actions after return | 10 / 10 | 10 / 10 | 10 / 10 | 10 / 10 |

The test types continuously until each task finishes. Throughput and total characters vary with scheduling and machine load. The success condition is an exact text match and zero blur events while the task produces all three rows.

Latencies include loopback HTTP and browser cancellation. They exclude model time and screen repaint. The pending action waits for a missing element. Results do not predict how long a network request, an already dispatched click or a slow application will take. The demo intentionally waits between steps. Its runtime measures the pacing of the example.

### Reproduce

Use a source checkout with Node 22.13 or later.

```sh
npm ci
npm run browser:install
npm test
npm run eval -- --runs 10 --json trials.json
```

The browser install is optional if a compatible Edge or Chrome is present. For a short smoke run use `npm run eval -- --runs 1 --pace 0.15`. The default pace is 1. A failed trial exits nonzero. Run against public, non-sensitive fixtures only.

1. The [harness](../scripts/evaluate.js) starts a local viewer and a separate headless browser for the task. The viewer itself runs in a second Chromium process. A negative control moves focus off the editor and types a known string. The harness must detect both a blur event and a text mismatch.
2. Each measured run types a repeating sequence with Playwright's keyboard API into the focused viewer. It compares the final text with the initial draft plus the entire sequence. It never refocuses during measurement.
3. Meanwhile a fixed recipe filters a local catalog, selects three entries by price, types their uses and reads back the table. The harness requires exact rows, at least eight driver clicks, at least one preview update and an enabled download control. The [viewer tests](../test/viewer.test.js) separately download and compare the CSV bytes.
4. A separate MCP-mode session starts a pending action. The harness pauses over the same control API as the viewer, takes over, tries forbidden operations, hands back, attempts a stale write and inspects again. [End-to-end tests](../test/integration-mcp.test.js) exercise the actual CLI, stdio client and manual edits. [Parallel tests](../test/parallel.test.js) check that a second client keeps working while the first is held.

## Opening and closing a window

Version 0.4.0 adds `--open`. We tested the three commands below on the same PC, once in an isolated Windows desktop with Edge and once in a Debian 13 virtual machine with Chromium, Xvfb and Openbox. Each opened a real graphical window. All six runs reached the expected screen, kept the private link out of terminal output, exited with code 0 after a normal window close and left no tracked child process. [Window checks and timings](results/launch-0.4.0.json)

From a checkout with a desktop, dependencies and a full browser, try the commands one at a time.

```sh
node bin/sparemouse.js --open
node bin/sparemouse.js team --open
node bin/sparemouse.js board --open
```

Look for the live catalog image, the parallel demo button and the workspace list or empty board respectively. Check that the terminal reports `window opened.` without showing a control URL. Save results and close the main tab before trying the next command. The [automated checks](../test/viewer-window.test.js) use headless windows to exercise the same launch path, including the copy prompt, blocked clipboard fallback, board links and shutdown during startup.

Opening a window can bring it to the foreground. The typing measurements above start after the editor has focus. They do not test whether every native application keeps focus during launch.

## What Windows saw

The optional [Windows observer](../scripts/windows-observe.ps1) samples the foreground window handle, cursor position and clipboard sequence number. It reports change counts only. It records no window names, coordinates, clipboard contents or typed text.

| Observation interval | Valid samples | Foreground changes | Pointer changes | Clipboard sequence changes |
| --- | ---: | ---: | ---: | ---: |
| [Idle control, 30 seconds](results/windows-control.json) | 649 | 0 | 0 | 0 |
| [0.3.0, 345 seconds during and after the paired run](results/windows-active-0.3.0.json) | 7,367 | 0 | 0 | 0 |
| [0.2.0, 265 seconds covering all ten trials](results/windows-active-0.2.0.json) | 5,696 | 0 | 0 | 0 |
| [0.1.0, 245 seconds covering all ten trials](results/windows-active.json) | 5,255 | 0 | 0 | 0 |

To repeat this comparison, keep the desktop still. Run the observer once at idle and once alongside the harness. Start it in the background before the harness to avoid changing foreground windows yourself.

```powershell
powershell.exe -NoProfile -File scripts/windows-observe.ps1 -Seconds 30
$sample = Start-Process powershell.exe -WindowStyle Hidden -PassThru -RedirectStandardOutput active.json -ArgumentList '-NoProfile','-File','scripts/windows-observe.ps1','-Seconds','265'
Start-Sleep -Seconds 2
node scripts/evaluate.js --runs 10 --json trials.json
$sample.WaitForExit()
Get-Content active.json
```

The observer requests a sample every 40 ms. Scheduler overhead reduces the actual rate. Brief changes between samples and focus moves inside one window can escape detection. Concurrent desktop activity can also cause unrelated changes. A missing reading is inconclusive. Neither this check nor synthetic keyboard input certifies every physical keyboard, Windows app, IME, extension or OS.

## A separate agent walkthrough

In a live review, a coding assistant used the MCP SDK to inspect the offline catalog, select **Code**, choose **Branch** and **Snippet**, and fill in two use cases. It checked the $18 monthly total and asked the operator to review the result. The image below was captured from the connected viewer. The task differs from the scripted design-tool demo. One successful walkthrough says little about the accuracy of other models.

![The MCP client pauses after filling in two code-tool selections for review](assets/handoff.png)

## Linux desktop

Three [integration checks passed on Ubuntu 24.04 x64](https://github.com/wind127/sparemouse/actions/runs/49741535850) with a local Docker daemon, the default image built from source and real GUI applications. The clients in these checks use deterministic instructions. No model or human typing speed is being measured.

| Check | Required outcome |
| --- | --- |
| [MCP to native applications](../test/desktop.integration.js) | Inspect a 960 × 640 frame, write bilingual text, stop for human review, save a changed copy, reject stale input, enter four cells in Gnumeric, verify exact CSV values, open Galculator and return to Mousepad. |
| [Operator viewer](../test/desktop-viewer.integration.js) | Use the actual toolbar, verify the downloaded text before and after the edit and read back a saved cell from a browser download. |
| [One browser and one desktop](../test/mixed.integration.js) | Show two distinct previews on the live board, pause or take over either session while the other writes, then close the desktop and confirm its container disappears while the browser continues. |

While a desktop runs or waits for review, download requests must fail. A second viewer cannot export while another has control. A download attempted after handback must fail too. [See an actual viewer capture](assets/desktop.jpg).

Reproduce on a Linux host with local Docker after `npm ci` and `npm run browser:install`.

```sh
docker build -t sparemouse-desktop:0.3.0 ./desktop
npm run test:desktop
```

These checks do not cover Docker Desktop on macOS or Windows, every Linux distribution, arbitrary applications, formula round trips or simultaneous physical keyboard input. The Windows browser measurements above do not measure the desktop backend.

## Other checks

- [Session tests](../test/session.test.js) cover interrupted calls, navigation races, stale revisions, second viewers and ownership changes.
- [Browser tests](../test/browser.test.js) exercise actual Chromium, cancellation, redirects, origin restrictions and blocked popups.
- [Isolation tests](../test/isolation.test.js) distinguish two concurrent profiles using cookies, local storage, keystrokes and independent shutdown.
- [Link sheet tests](../test/links.test.js) use a local HTTP fixture for non-ASCII CSV, formula-like fields, redirects, partial results and errors including fragment navigation on a 404.
- [Demo tests](../test/demo.test.js) check corrections, missing rows, repeat runs and interruption during typing.
- [Board tests](../test/board.test.js) verify discovery, private links, human control and removal of closed workspaces.
- [Touch tests](../test/touch.test.js) drive an emulated small screen with touch gestures. A swipe must scroll the remote form while the local page stays still. Dragging cannot click a field or carry an old swipe across a handoff.
- [Language tests](../test/language.test.js) check a Chinese locale, language changes in a live session, private drafts and unmodified agent messages. The interface translation is local to each viewer tab.

Report reproducible counterexamples with the OS, browser, command and a minimal public fixture. Never include private viewer URLs.
