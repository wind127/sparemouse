# First-run checklist

[Install with one prompt](prompts.md#demo) or follow the [manual steps](../INSTALL.md). The Windows launchers and `--open` bring up a temporary window. Switch back to your editor to work while the task runs. Download results before closing the main window or pressing **Ctrl+C**.

1. Start the demo. Type one sentence into the editor. Verify that the sentence survives while the shortlist fills.
2. During a use-case entry, click **Take over**, select the field and replace the note. Click **Hand back**. Confirm the downloaded CSV contains your edit.
3. Try the **Link sheet** with `https://example.org/`. The page title should be *Example Domain*. Check the Status column for sites that need other resource origins.
4. Connect a client using the [MCP guide](mcp.md) and request a handoff. Confirm a fresh snapshot is required when control returns.
5. For multiple agents, check both names on the board. Pause one, keep working in the other, then close the paused client's process. Its preview should disappear.
6. For the optional [Linux desktop](desktop.md), edit the agent's saved note, save the revision and download it. Verify the copy before ending the session.
7. For the [team queue](team.md), start two scripts and pause just one. The other should finish. Resume the first task and check the combined CSV for five rows.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| No browser found | Use Edge or Chrome, or run `npx -y playwright-core@1.66.0 install chromium --no-remove`. The [Windows ZIP](../INSTALL.md) has its own Playwright installer. |
| `doctor` works but `--open` fails | A headless shell can run tasks but cannot show a window. Check the desktop session and use a full browser. To open the viewer yourself, omit `--open`, follow the private link on the same computer and stop the process with Ctrl+C. |
| npm stops during installation | Check `npm ping` and access to GitHub Releases. Use your network's approved npm and proxy settings. Keep TLS checks on. The [Windows ZIP](windows.md) includes dependencies and runs with Edge without fetching npm packages. |
| A public HTTPS site times out consistently | Check its exact origins. If your network needs a proxy, see [trusted local proxy setup](network.md). |
| An assigned worker stays idle | Ask the connected client to call `task_next`. After handback it must claim again. Only `mcp --worker` sessions accept assignments. |
| The demo works but the site looks incomplete | Identify the required resource origins. Allow only the ones you trust. WebSockets and additional tabs are unsupported. |
| The browser is waiting for the first tool call | Ask your client to call `browser_inspect`. When an origin is configured, use `browser_step` with `goto` after the first inspection. |
| A viewer shows “In use” after a refresh | A viewer owns input until release. Pause to reclaim it, then take over again. |
| The editor lost its draft | Drafts exist only in the current document. Use your usual editor for work you need to keep. |
| The server is running but `watch` finds nothing | Run `watch` in the same OS account and environment as the MCP process, including the same `SPAREMOUSE_RUNTIME_DIR` when customized. The standalone demo is separate. |
| A local script or app changed the page during takeover | Check visible state and ask the agent to inspect again. A website can keep running scripts while agent input is paused. |
