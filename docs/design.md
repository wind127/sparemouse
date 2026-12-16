# Product brief

## Outcome

A person can keep editing while an agent works in a separate browser or Linux desktop. They can stop automation, interact with the same workspace and give it back. The owner decides which sites to expose or which saved files to export. The default experience is inspectable without an API key.

| Job | First action | Evidence of success |
| --- | --- | --- |
| Try it while typing | Start the built-in shortlist | The draft survives, the browser operates its form, and a CSV is available. |
| Turn links into a source sheet | Supply URLs | Each row carries its source and either page metadata or a visible failure. |
| Check an app with an existing agent | Start MCP with an explicit origin | The agent reads the page, acts on current references and can ask for help. |
| Correct a field | Take over, edit, return control | The agent cannot read or type through SpareMouse during control. A prior step cannot be replayed on the changed page. |
| Prepare a release checklist | Start a desktop session, save a note, ask for review | The reviewer can edit the same document and keep a copy after the session ends. |
| Supervise a browser and a desktop | Open the private board | Either agent can continue when its neighbor is paused, held by a person or closed. |

## Interaction

```text
     SpareMouse                    Demo     Link sheet     Connect
     ┌─────────────────┐  ┌─────────────────────────────────────┐
     │ Your draft      │  │ Agent browser        Current origin │
     │                 │  │                                     │
     │ Editable text   │  │ Live pixels from headless Chromium  │
     │                 │  │                 ↖ Agent             │
     │ Local counter   │  │                                     │
     └─────────────────┘  └─────────────────────────────────────┘
      Current task and result                  Pause   Take over
```

A continuous dark work surface frames a light live browser. Ink #121933, slate #253252, paper #F6F9FF, blue #4968F3, tangerine #FF784C and mint #62DFBF distinguish ownership and state. The interface uses a native sans serif, with a monospace editor and URL. Controls have text as well as color. The editor is a place to work, never a required input to the agent. Keep its content in the viewer. Make the pointer the memorable motion. Avoid navigation, focus changes or modal interruptions when a step completes.

The original dashboard idea had several task cards and a scrolling log. That competes with the only side-by-side comparison that matters. The first view instead dedicates the space to two surfaces, one action strip and a small set of explicit controls. On smaller screens the two surfaces stack.

People running multiple MCP processes can open a separate board. Each preview links to its own viewer. The board polls while visible and suppresses the image on the next refresh after takeover. It never sends keystrokes or restores agent control.

The Linux backend reuses the same session controller. A private X display receives pointer input and clipboard pastes. The application bar appears only for the current human operator. It keeps launching an app, saving inside it and exporting a copy as three distinct actions. Only a fixed note and the first sheet of a fixed workbook can leave through the download buttons.

## Parallel work

The team view keeps active browser previews on the left and the queue on the right. Each card opens the existing private viewer for takeover. Individual pauses hold a slot. A queue hold blocks new starts while allowing active tasks to finish. A one-click example runs the same catalog task for two categories and merges the verified rows only after both succeed.

Each disposable task owns a separate browser. An opted-in MCP worker owns its longer-lived browser or desktop and accepts at most one active assignment. The queue stores worker instance IDs. Names and process IDs help the operator choose but cannot redirect queued work to a replacement process.

The scheduler considers tasks in submission order and skips unavailable workers and unresolved dependencies. New tasks only depend on existing ones, so cycles cannot form. The worker retains one result until the queue confirms receipt. After a lost reply, the queue looks up that task ID. Only a matching lookup renews the 30-second assignment lifetime. Neither a duplicate completion nor late cancellation replaces a recorded result.

## Release gates

1. Verify reported behavior against primary sources. No claims of a unique invention or universal machine isolation.
2. Ship a working local example, user-provided links, and a real stdio MCP integration. Bind the viewer to loopback and keep its control secret separate from agent messages.
3. Test the controller under interruption and stale input, check a real browser and an independent editor, and run a clean installation of the packaged artifact.
4. Publish bilingual onboarding, a capture of the running app, reproducible measurements, limitations, source and a pinned release. Recheck the public links and workflow results.
