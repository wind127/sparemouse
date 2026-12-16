# Can you keep typing?

The question has two parts. Did the editor receive exactly what was typed? Did the browser actually finish its task? A browser that does nothing would score perfectly on the first question.

## Release measurement

**10 of 10 paired trials passed.** Windows x64, Node 22.17.1, Playwright Chromium 160.0.8195.19, Chromium sandbox enabled, 16 December 2026. These are observations on one computer. [Raw trial results](results/full-eval.json) include every run and the deliberate failure check.

| During the ten trials | Observed |
| --- | ---: |
| Synthetic characters received in the editor, exact match | 3,078 / 3,078 |
| Editor blur events | 0 |
| Remote browser clicks reported by the driver | 80 |
| Verified rows across 10 independently created sheets | 30 / 30 |
| Viewer image load events during typing | 626 |
| Median time from typing start to completion | 19.33 s |
| Median pause acknowledgement during a pending MCP action | 8 ms |
| Slowest pause acknowledgement | 48 ms |
| Median transfer from paused to human control | 4 ms |
| Blocked reads, screenshots and writes while held | 30 / 30 |
| Rejected pre-handoff actions after return | 10 / 10 |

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

### What Windows saw

The optional [Windows observer](../scripts/windows-observe.ps1) samples the foreground window handle, cursor position and clipboard sequence number. It reports change counts only. It records no window names, coordinates, clipboard contents or typed text.

| Observation interval | Valid samples | Foreground changes | Pointer changes | Clipboard sequence changes |
| --- | ---: | ---: | ---: | ---: |
| [Idle control, 30 seconds](results/windows-control.json) | 649 | 0 | 0 | 0 |
| [245 seconds covering the ten trials](results/windows-active.json) | 5,255 | 0 | 0 | 0 |

To repeat this comparison, keep the desktop still. Run the observer once at idle and once alongside the harness. Start it in the background before the harness to avoid changing foreground windows yourself.

```powershell
powershell.exe -NoProfile -File scripts/windows-observe.ps1 -Seconds 30
$sample = Start-Process powershell.exe -WindowStyle Hidden -PassThru -RedirectStandardOutput active.json -ArgumentList '-NoProfile','-File','scripts/windows-observe.ps1','-Seconds','245'
Start-Sleep -Seconds 2
node scripts/evaluate.js --runs 10 --json trials.json
$sample.WaitForExit()
Get-Content active.json
```

The observer requests a sample every 40 ms. Scheduler overhead reduces the actual rate. Brief changes between samples and focus moves inside one window can escape detection. Concurrent desktop activity can also cause unrelated changes. A missing reading is inconclusive. Neither this check nor synthetic keyboard input certifies every physical keyboard, Windows app, IME, extension or OS.

## A separate agent walkthrough

In a live review, a coding assistant used the MCP SDK to inspect the offline catalog, select **Code**, choose **Branch** and **Snippet**, and fill in two use cases. It checked the $18 monthly total and asked the operator to review the result. The image below was captured from the connected viewer. The task differs from the scripted design-tool demo. One successful walkthrough says little about the accuracy of other models.

![The MCP client pauses after filling in two code-tool selections for review](assets/handoff.png)

## Other checks

- [Session tests](../test/session.test.js) cover interrupted calls, navigation races, stale revisions, second viewers and ownership changes.
- [Browser tests](../test/browser.test.js) exercise actual Chromium, cancellation, redirects, origin restrictions and blocked popups.
- [Isolation tests](../test/isolation.test.js) distinguish two concurrent profiles using cookies, local storage, keystrokes and independent shutdown.
- [Link sheet tests](../test/links.test.js) use a local HTTP fixture for non-ASCII CSV, formula-like fields, redirects, partial results and errors including fragment navigation on a 404.
- [Demo tests](../test/demo.test.js) check corrections, missing rows, repeat runs and interruption during typing.
- [Board tests](../test/board.test.js) verify discovery, private links, human control and removal of closed workspaces.

Report reproducible counterexamples with the OS, browser, command and a minimal public fixture. Never include private viewer URLs.
