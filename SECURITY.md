# Trust boundaries

SpareMouse is a local tool for a single trusted OS account. A new browser profile separates input and browsing state from your everyday profile. The browser runs on your machine and shares its network. It is not a virtual machine, a hostile-code sandbox or a substitute for network isolation.

## Before you run

- The Windows launchers and `--open` open a dedicated temporary viewer on your desktop. It can take focus when it opens. It keeps the control token in that tab, out of the terminal and address bar. Closing the main window ends its local service and closes viewer tabs it opened. Save exports first. Manually downloaded files remain on your computer.
- Keep the browser updated and its sandbox enabled. The explicit `SPAREMOUSE_NO_SANDBOX=1` opt-out is intended only for an already isolated test environment. Do not use it to browse untrusted pages.
- The viewer listens on a random port on `127.0.0.1`. The URL fragment is a bearer secret. **Anyone who can reach the service and has the link can see the browser and take control.** The board link gives access to all discovered MCP sessions. Never share these URLs, proxy the viewer to the Internet, or paste a link into an agent chat.
- Operator links are held in the viewer tab's session storage. MCP processes write a local discovery record in `~/.sparemouse/run`. It is removed on normal shutdown. A crash can leave an inactive record. The operator and MCP process must use the same account and runtime directory. On a shared computer protect that directory and your browser profile.
- A holder of the viewer link may pause a second viewer's manual session to recover access. Only one viewer can send manual input at a time. All holders of the same link are trusted. The board hides the live image during manual control, but anyone with board access can open the individual viewer.
- This protocol does not restrict a local agent's other capabilities. An agent with access to your shell or files may be able to read discovery records or run `watch`. Give your agent the least privilege it needs.

## Data and network

The [team queue](docs/team.md) link grants control over its queued work and access to opted-in worker links, task results and previews. Each worker remains in the same browser profile or container between assignments. Use separate processes for separate identities. Connecting two workers does not isolate them from a local client with file or shell access. The task ID identifies one assignment. The worker's bearer link authenticates the operator.

Selecting an earlier task authorizes the queue to send that result as plain text to the selected worker, including results that arrive later. Treat it as untrusted data. Review the finished result before choosing a recipient if it might contain private content. Neither the task ID nor the worker's handoff gate can undo actions already dispatched. An assignment expires when the queue stops renewing it for 30 seconds.

The draft editor runs in the viewer. Its contents are never part of the agent observation. Closing or refreshing the tab can lose the draft. The agent sees the remote page's accessibility tree and can request a screenshot. Your MCP client or model provider may store information received from tools. Page text, image pixels and handback notes may contain secrets. URL query strings and fragments are omitted from the top-level URL in agent snapshots, but may still appear in page content or errors.

The built-in demo serves local fixtures. MCP defaults to that demo. With `--allow`, trusted origins replace the demo. The link sheet trusts all origins in the batch together. Every path on a listed origin can be reached. Do not mix private and untrusted sites, include credentials in URLs, or give access to an administrative interface. Link sheets retain input URLs and final URLs, including query strings, in the CSV.

Chromium routing and proxy configuration restrict ordinary page requests to listed HTTP(S) origins. Service workers, WebSockets, extra tabs and automatic file downloads are unsupported. Sites requiring other origins, live sockets, enterprise proxies, certificates or a persistent login may not work. The policy trusts the browser, host resolver and allowed sites. It does not isolate the machine's entire network stack. Even a page load may have side effects. Treat returned data as untrusted, including text that tries to instruct an agent.

With the optional [HTTPS proxy setting](docs/network.md), the browser sends allowed HTTPS destinations through a temporary authenticated loopback filter and the local proxy you select. Trust that proxy and your machine's certificate store. The proxy sees target hosts, ports and traffic timing. Plain HTTP origins you allow still connect directly. Keep the setting unset if you do not need it.

## Optional Windows host window

The experimental [Windows Direct integration](docs/windows-native.md) operates **a real window in your signed-in account**. The current source uses Direct for every `mcp --windows` connection, including existing registrations that omit `--mode`. The operator chooses one window in the private viewer and approves input and images independently. Anyone with the private viewer or board link can see eligible window titles and grant access. Keep both links private.

- The grant covers the window, including document changes inside it. It does not restrict what an app can do after a button is invoked. A text edit can replace the whole document. Share only trusted, non-sensitive windows. Screen images and control values may reach your model and its logs.
- **An app can take focus.** SpareMouse does not monitor foreground changes or pause on a title or focus change alone. Cua Driver determines which controls support background input, including in WPF applications. Embedded links can open other content. Browser workspace origin limits do not apply to a host window.
- SpareMouse checks the window instance, listens for its destruction to detect handle reuse, and passes the latest control token to the embedded Cua Driver SDK. Each action targets the approved window with background delivery. There is no global input, foreground fallback or automatic window restore.
- A confirmed delivery cannot establish that the intended task completed or that focus stayed put. Read back the expected result. Never repeat an uncertain write automatically. If background delivery cannot be verified, stop and check the app.
- SpareMouse withholds captures when the control tree is incomplete or contains a detected protected field. An app can mislabel controls or display secrets elsewhere in the window.
- Pause or take over to block new reads and writes. Wait for **Your turn** before editing the real app. Already dispatched input may still complete. Handback keeps the grant and requires a fresh inspection.
- Closing a viewer tab leaves the grant in effect. Revoke it or stop the MCP connection. Revocation stops this workspace. It does not undo changes or close the app. The per-window mutex coordinates SpareMouse processes only. Another MCP server, a shell or a local user has independent capabilities.
- The optional Windows runtime uses pinned native packages and a separate Node process. It is not a security sandbox. Run it at ordinary user privileges. Do not use privileged, payment, credential or other sensitive windows.

## Optional Linux desktop

Build the [desktop](docs/desktop.md) from a trusted source. The adapter uses the local Docker CLI and checks the socket or named pipe. It requests the local `sparemouse-desktop:0.3.0` image with pulling disabled. If Docker reports that this image is missing, it also tries the local `sparemouse-desktop:0.2.0`. Both tags can be replaced locally. Trust your Docker configuration and any process with access to it. A local socket can itself lead to a remote daemon. Container isolation depends on your host and Docker configuration.

The container runs as UID 10001 with no capabilities, no new privileges, a read-only root, temporary storage and resource limits. SpareMouse requests `--network=none` and publishes no ports. It sends commands and receives images and results through pipes. It shares no host input device, clipboard, display or filesystem mount. X11 applications within the same container share a display and clipboard. Treat everything in that desktop as visible to all its applications. Pausing an agent does not suspend them.

The viewer's current operator can request saved UTF-8 notes and the first sheet of a saved Gnumeric workbook as CSV. The adapter restricts filenames and sizes. Check all content before use. Only the desktop container is offline. The MCP client, viewer and other tools still run outside that container. The client may forward observations and screenshots to a remote model. Avoid entering secrets. A session can end abruptly and lose unsaved work or leave an inactive container after a daemon failure.

## During handoff

Pausing blocks new agent observations and actions. A scripted recipe finishes its current atomic browser call before the operator can type. A pending MCP call receives a cancellation signal. Website scripts, timers, network requests and changes already made can continue. No action can undo an earlier submission. Check visible state before retrying. After handback the agent can read the page again, including form values and any account you granted access to. Prefer a test account.

## Reporting a concern

Use [GitHub's private reporting form](https://github.com/wind127/sparemouse/security/advisories/new) if enabled. If unavailable, open a minimal issue asking for a private contact channel. Leave out secrets, local URLs and sensitive details.
