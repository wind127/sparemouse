# First-run checklist

1. Open the viewer from a fresh terminal and start the demo. Type one sentence into the editor. Verify that the sentence survives while the shortlist fills.
2. During a use-case entry, click **Take over**, select the field and replace the note. Click **Hand back**. Confirm the downloaded CSV contains your edit.
3. Try the **Link sheet** with `https://example.org/`. The page title should be *Example Domain*. Check the Status column for sites that need other resource origins.
4. Connect a client using the [MCP guide](mcp.md) and request a handoff. Confirm a fresh snapshot is required when control returns.
5. For multiple agents, check both names on the board. Pause one, keep working in the other, then close the paused client's process. Its preview should disappear.
6. For the optional [Linux desktop](desktop.md), edit the agent's saved note, save the revision and download it. Verify the copy before ending the session.
7. For the [team queue](team.md), start two scripts and pause just one. The other should finish. Resume the first task and check the combined CSV for five rows.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| No browser found | Run `npx -y playwright-core@1.66.0 install chromium --only-shell --no-remove` or use a system Edge or Chrome. |
| A public HTTPS site times out consistently | Check its exact origins. If your network needs a proxy, see [trusted local proxy setup](network.md). |
| An assigned worker stays idle | Ask the connected client to call `task_next`. After handback it must claim again. Only `mcp --worker` sessions accept assignments. |
| The demo works but the site looks incomplete | Identify the required resource origins. Allow only the ones you trust. WebSockets and additional tabs are unsupported. |
| The browser is waiting for the first tool call | Ask your client to call `browser_inspect`. When an origin is configured, use `browser_step` with `goto` after the first inspection. |
| A viewer shows “In use” after a refresh | A viewer owns input until release. Pause to reclaim it, then take over again. |
| The editor lost its draft | Drafts exist only in the current document. Use your usual editor for work you need to keep. |
| The server is running but `watch` finds nothing | Run `watch` in the same OS account and environment as the MCP process, including the same `SPAREMOUSE_RUNTIME_DIR` when customized. The standalone demo has its own terminal link. |
| A local script or app changed the page during takeover | Check visible state and ask the agent to inspect again. A website can keep running scripts while agent input is paused. |
