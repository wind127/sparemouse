# Two-worker MCP evaluation

## The $25 budget test

Could two agents share a quote while keeping separate shortlists? On 16 December 2026, two Codex conversations each drove their own Edge browser on Windows with SpareMouse 0.3.1 and Node 24.24.0. A local relay used the MCP SDK over stdio to forward each agent's calls. The agents chose the actions. The tools and prices came from the offline catalog. No purchase was made.

| Task | What the browser showed |
| --- | --- |
| Scout chose a mockup tool | [Stacklet, $12](assets/budget-scout.jpg), with the note “制作设计样稿” |
| Editor chose a snippet manager | Snippet, $10, with the note “保存代码片段” |
| Editor received Scout's quote as text | [One Snippet row, still $10](assets/budget-editor.jpg), with the note “Stacklet 12 + Snippet 10，合计 22，剩余 3” |

All three submissions matched their fields on inspection. The $22 total and $3 balance appeared in Editor's note. Each browser kept its own subtotal. The first two assignments overlapped for **10.686 seconds** from the later claim to the earlier completion. This was one run with 20 tool calls and no reported tool errors. [Inspect the call counts, timestamps and field values](results/codex-0.3.1.json).

## Two Codex agents, one budget

On 16 December 2026 two Codex agents in separate conversations each drove a real Chromium browser on Windows. Each had access to its own SpareMouse worker through a local test relay using the official MCP SDK over stdio. The relay queued instructions and forwarded the agents' tool calls. Each agent chose what to click and type from the accessibility tree. The catalog and prices were offline fixtures.

| Assignment | Browser action | Verified result |
| --- | --- | --- |
| Scout | Find the cheapest Design tool under $15, add it and write a short note in Chinese. | Glyph, $6, “绘制 SVG 图标” |
| Editor | Do the same for Code in its own browser. | Branch, $8, “审查代码变更” |
| Editor, after Scout | Use Scout's submitted text and the existing Branch row to record the combined cost. | “Glyph 月费 6 美元，Branch 月费 8 美元，月费合计 14 美元。” |

The first two assignments overlapped for 32 seconds from the later claim to the earlier completion call. All three submissions matched the field values in each agent's last `browser_inspect`. The second browser still had just one row and its own $8 subtotal. The $14 combined figure appears in the editable note. [View call counts, timestamps and readbacks](results/codex-0.3.0.json)

| Scout's browser | Editor's browser |
| --- | --- |
| ![Glyph on the design shortlist with a Chinese note](assets/codex-scout.jpg) | ![Branch with the caret at the end of the combined fourteen-dollar note](assets/codex-editor.jpg) |

To try it, [connect two workers](team.md#give-an-agent-a-task), queue the first two assignments independently and set the third to wait for Scout. Ask each client to inspect its page again before submitting the exact field text. The screenshot shows the end of the long note. The linked report contains the full value. This was one live exercise. The repeatable checks below use scripted clients.

## Link exports in 0.3.1

One macOS run of the 0.3.0 release tests saw only one of two expected requests. The same commit passed on rerun. We could not establish the cause. Investigating the missing request exposed a separate, reproducible problem. A browser that did not start could leave the URL out of the downloaded sheet.

The [isolation test](../test/team.test.js) now sets a different cookie in each browser on the same local origin. Both browsers must present their own cookie before either follows its final redirect. One receives HTTP 200 and the other receives HTTP 404. The test checks all six requests, the two terminal states, the exact Chinese metadata and the complete CSV in input order. [All 20 trials](results/links-0.3.1.json) passed on Windows 11 x64 with Node 24.24.0 and the Chromium sandbox enabled. Each trial used a new Node process.

The [operator test](../test/team-export.test.js) downloads one row and the full sheet after one successful visit, a missing browser executable and a cancellation. It verifies the English and Chinese counts, checks the 360-pixel layout and simulates a second operator changing the queue just before download. The [fault tests](../test/link-failure.test.js) use controlled errors to check startup, navigation, disconnection, cancellation and cleanup. They also check that a replacement batch of the same size cannot silently take the place of the displayed sheet.

Run the checks from a checkout with dependencies and a supported browser installed.

```sh
node --test --test-concurrency=1 test/team.test.js test/team-export.test.js test/link-failure.test.js
```

## Repeatable protocol checks

[The harness](../scripts/evaluate-team.js) starts two CLI processes using the official MCP stdio client. Scout and Editor each get a headless browser. A local team server with two slots schedules three tasks. The clients follow a fixed script, so the test needs no model, login, API key or external website.

## Two-browser results

On 16 December 2026, the two-worker check ran on Windows x64, Node 22.17.1, with the Chromium sandbox enabled. Every trial passed. Both versions ran three assignments per trial.

| Check | [0.4.0, three trials](results/team-0.4.0.json) | [0.3.0, ten trials](results/team-0.3.0.json) |
| --- | ---: | ---: |
| Completed assignments | 9 of 9 | 30 of 30 |
| Exact transfer of the selected result | 3 of 3 | 10 of 10 |
| Rejected stale submissions | 12 of 12 | 40 of 40 |
| Rejected duplicate completions | 3 of 3 | 10 of 10 |
| Clean shutdown and discovery cleanup | 3 of 3 | 10 of 10 |
| Median operator takeover acknowledgement | 7 ms | 7 ms |
| Median time from resuming dispatch to Editor receiving the result | 10 ms | 11 ms |
| Median duration including setup, intentional holds and cleanup | 7.78 s | 11.06 s |

The clients were already waiting for work. These latencies exclude model inference and do not measure how quickly a person would see the next frame. Polling intervals, browser launch time and local load vary.

## Mixed desktop trial

**0.4.0.** All four [desktop integration tests](../test/mixed.integration.js) passed in a local Debian 13 virtual machine. In a separate [scripted four-task run](results/mixed-0.4.0.json), a browser sent a $9 quote to the offline desktop. An operator action changed quantity from 2 to 3. Gnumeric recalculated `D2` from 18 to 27 and the downloaded CSV contained 27. The approved value went back to the browser. All four tasks finished and the temporary container was removed. This run used Node 24.24.0 and the existing `sparemouse-desktop:0.3.0` image.

In a separate [local integration run](results/mixed-0.3.0.json) on 16 December 2026, a Windows machine ran an offline Debian 13 guest with two virtual CPUs and 1,072 MiB RAM. The guest used Node 24.24.0, Chromium and the existing `sparemouse-desktop:0.2.0` Docker image. Four tasks completed in 19.0 seconds after the guest started the harness.

The browser read Swatch's price of $9. The Linux worker saved a bilingual note in Mousepad and calculated `=B2*C2` in Gnumeric. A test operator changed the quantity from 2 to 3. The saved CSV amount changed from 18 to 27. The result went back to the browser. Two takeovers hid the previews and rejected stale submissions. The container count returned to zero.

The operator and agents were driven by test code. The timing excludes VM boot and image preparation. This describes a single local VM run. For the related repeatable CI scenario, see [the browser and desktop handoff test](../test/team-mixed.integration.js). It transfers a quote and checks exported values and independent shutdown. Use `npm run test:desktop` with a local Linux Docker engine and the [prepared image](desktop.md).

A later run of all four integration files under load exposed two failures with that older image. A native window did not appear within six seconds, and the first blank sheet conversion failed. The 0.3.0 image prepares a blank workbook during the build and allows more time for a cold application launch. The older local image remains compatible but retains its original startup limits.

### Retest with the 0.3.0 image

Early 0.3.0 runs also exposed an empty note, a disconnected MCP process, a mismatched CSV and a viewer navigation timeout that left the test process running. We added window response checks, a wait for the unsaved marker to clear, independent teardown for the viewer and desktop, and a check for containers that Docker had already removed. These failures did not establish a single common cause.

The [final offline VM run](results/desktop-0.3.0.json) passed **all four integration tests** with no skips on the same two virtual CPUs and 1,072 MiB of memory. A separate four-task handoff took 20.5 seconds and repeated the 18 to 27 recalculation. We observed five starts of the new image, no out-of-memory kills and zero remaining containers. The VM reused the earlier image's verified Debian dependency layers and rebuilt the 0.3.0 runtime. The [Linux workflow](../.github/workflows/desktop.yml) builds from the full Dockerfile.

![Gnumeric with the formula bar showing B2 times C2 and a total of 27 after the edit](assets/desktop-sheet.jpg)

## How much memory do parallel browsers use?

We measured the queue process and its browser descendants on Windows x64 with Node 22.17.1. These are medians of the sampled peaks from [three runs at each setting](results/windows-memory-0.3.0.json). The built-in scripts paused as they began entering a note. Every run ended with zero tracked processes left and zero incomplete samples.

| Browser slots | Private bytes (MiB) | Sum of working sets (MiB) |
| ---: | ---: | ---: |
| 1 | 248.7 | 331.9 |
| 2 | 382.5 | 570.1 |
| 4 | 644.4 | 1,036.6 |

From the checkout, run each of the following commands in PowerShell. The [sampler](../scripts/windows-team-memory.ps1) launches a [private demo queue](../scripts/memory-probe.js) and writes aggregate JSON.

```powershell
powershell.exe -NoProfile -File scripts/windows-team-memory.ps1 -Jobs 1
powershell.exe -NoProfile -File scripts/windows-team-memory.ps1 -Jobs 2
powershell.exe -NoProfile -File scripts/windows-team-memory.ps1 -Jobs 4
```

The sampler targets 100 ms intervals. Actual intervals vary and short peaks may be missed. The sum of working sets can count shared pages multiple times. The viewer, measurement tool, Docker and external MCP clients were excluded. A real website can use far more memory. The default of two slots leaves room for other work. Lowering the limit does not shut down existing clients.

## Run from a checkout

Use Node.js 22.13 or later. Install dependencies and a compatible Chromium browser before going offline. Skip the browser install if a supported browser is already available.

```sh
npm ci
npm run browser:install
npm run eval:team -- --runs 3 --json .work/team-evaluation.json
```

On Windows, PowerShell can remove the `--` separator when invoking `npm.ps1`. Use `npm.cmd` or run the Node script directly.

```powershell
npm.cmd run eval:team -- --runs 3 --json .work/team-evaluation.json
```

The direct command works on all supported platforms.

```sh
node scripts/evaluate-team.js --runs 3 --json .work/team-evaluation.json
```

The default is three trials. Use `--runs 1` for a quick check or up to 100 for repeated runs. The optional `--json` path receives the full report. The command prints one JSON object per trial and a summary, and exits nonzero if any trial fails.

Each trial creates a separate temporary `SPAREMOUSE_RUNTIME_DIR` and launches these commands concurrently through the SDK.

```sh
node bin/sparemouse.js mcp --worker --name Scout
node bin/sparemouse.js mcp --worker --name Editor
```

The operator uses authenticated loopback HTTP. Both browsers use the built-in Kitpick fixture at `https://demo.test/`. The harness sends no input to a host desktop and opens no visible viewer.

## What has to pass

1. **Scheduling.** Pause the queue and add one task for each worker, then a second Editor task that depends on Scout. Neither worker may claim a task until the queue resumes. The team must report both initial tasks running at the same time.
2. **Browser isolation.** Both clients select Swatch and fill the same field with different random notes. Each reads its own note back. Editor must keep working while an operator takes control of Scout.
3. **Control changes.** During takeover, Scout must lose access to task claims and browser snapshots. After handback, Scout must reclaim its task and inspect again. Four submissions must fail, covering a held browser, an unreclaimed task, an old control epoch and an old browser revision.
4. **Explicit handoff.** Editor finishes its draft first. Its dependent task must wait for Scout. Pause new starts again and let Scout submit the price it read, with a bilingual label and a random suffix. The result must be accepted while paused. Once resumed, Editor must receive exactly that text as task input. Its prior draft must remain intact until Editor replaces it.
5. **Completion.** Read the new field back, finish the dependent task, then try to replace its result with a second submission. The second submission must fail. The board must contain exactly three completed tasks with their expected worker IDs and results. Both clients must report no more work.
6. **Privacy and cleanup.** Check the MCP server metadata, tool definitions, tool replies and worker stderr for any of the three viewer tokens or the other worker’s private marker. Close the team server and clients. A leftover discovery record fails the trial even if the harness removes it.

## Reading the report

`passed` at the top level counts successful trials. Each trial has a Boolean `passed`, individual checks and elapsed times in milliseconds. A failed trial names its phase and omits raw browser content, viewer links, worker logs and tool payloads.

| Field | Measurement |
| --- | --- |
| `startupMs` | Start of the trial through discovery of both workers by the team |
| `teamDiscoveryMs` | The portion of startup spent starting the team server and finding the two ready clients |
| `dispatchMs` | First resume through both claims and the team's concurrent running state |
| `parallelEditsMs` | Both clients reading, editing and checking their respective pages |
| `takeoverMs` | Operator control request through confirmation by Scout's MCP status |
| `handoffMs` | Second resume through Editor receiving the exact upstream text |
| `shutdownMs` | Server and client shutdown, temporary directory cleanup and transcript checks |
| `totalMs` | Whole trial, including startup, deliberate holds, polling and shutdown |

These timings include local scheduling and browser overhead. The duplicate check covers the observed task history and rejected replay in one live run. It does not establish crash recovery or exactly-once execution across restarts. The credential check searches for known strings in the observed channels. The harness does not measure model quality, physical keyboard input or host foreground focus. See [the separate evaluation guide](evaluation.md) for foreground observations.
