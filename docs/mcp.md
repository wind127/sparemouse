# Connect your agent to SpareMouse

If you have the Codex CLI, select **Connect AI → Copy setup prompt** in the demo or copy the line below. Paste it into a local coding assistant to [set up the offline browser and open the board](../INSTALL.md#codex).

```text
Set up Codex MCP via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

Each MCP server process defaults to a temporary browser. Other modes are an [offline Linux desktop](desktop.md) with `--desktop` and an experimental [existing Windows window](windows-native.md) with `--windows` from source. Your client uses standard input and output. Closing the connection ends the workspace and leaves any attached Windows app open. Two chats reusing one server process share that workspace.

## Choose the browser's scope

With no `--allow` flag, the browser opens the built-in Kitpick demo at `https://demo.test/`. With an explicit allowlist it starts on a blank page. Pass one `--allow` flag per trusted HTTP or HTTPS origin. For example, `https://example.org` covers paths on that host. It excludes subdomains, HTTP and other ports. A page may load only partially if it relies on other origins.

Use Node.js 22.13 or newer and a Chromium browser supported by [SpareMouse](../README.md). From a source checkout, run `npm ci` before configuring your client. Run `npm run browser:install` if the machine needs Playwright Chromium.

The launch command for the v0.4.0 release is

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz mcp --allow https://example.org
```

The equivalent command from the repository root is

```sh
node bin/sparemouse.js mcp --allow https://example.org
```

Give the launch command to your client. Running it in a terminal starts a separate workspace that waits for protocol messages.

## Codex

For a checkout at `C:/work/sparemouse`, add this entry to `~/.codex/config.toml`. Change the script path to match your checkout. On macOS or Linux, use a path such as `/home/me/sparemouse/bin/sparemouse.js`.

```toml
[mcp_servers.sparemouse]
command = "node"
args = ["C:/work/sparemouse/bin/sparemouse.js", "mcp", "--allow", "https://example.org"]
startup_timeout_sec = 60
```

Alternatively, register the release with the [Codex MCP CLI](https://developers.openai.com/codex/mcp/).

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz mcp --allow https://example.org
```

Run `codex mcp list` to check the registration. Start a new session and ask Codex to use `browser_status` to verify the connection.

## Claude Desktop

Open **Settings → Developer → Edit Config**. Merge the `sparemouse` entry into any existing `mcpServers` object in `claude_desktop_config.json`. Use the absolute path to the script. If Claude cannot find Node, use its full executable path for `command` as well.

```json
{
  "mcpServers": {
    "sparemouse": {
      "command": "node",
      "args": ["C:/work/sparemouse/bin/sparemouse.js", "mcp", "--allow", "https://example.org"]
    }
  }
}
```

Fully quit and reopen Claude Desktop to load the server. The [local MCP setup guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers) lists config and log locations.

## Watch and take over

Ask the agent to try a read-only task.

> Use SpareMouse to open https://example.org/ and report the page title. Stop there.

In your own terminal, run one of the following commands to find the running workspace.

```sh
# Source checkout
node bin/sparemouse.js watch

# v0.4.0 release
npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz watch
```

Open the matching viewer URL yourself. **Anyone with access to that local URL can control the workspace.** Keep it out of chat, screenshots and logs. Never ask the agent to run `watch`.

To rehearse a handoff without an external site, remove both `--allow` and its value, restart the client and ask the agent to try this task.

> Open https://demo.test/ in SpareMouse. Click Design, then request my help to choose a budget. Wait until I hand the page back. Inspect the page again and tell me which filters are active.

Choose **Take over**, click **Under $15**, then **Hand back**. Tell the agent to continue if your client ended its turn. It should see both **Design** and **Under $15** selected. Only the viewer can restore agent control. A handback note is visible to the agent.

## Watch several agents

Run one MCP server process per agent. Add `--name Design` to the first launch command and `--name QA` to the second. Each browser process owns a separate Chromium profile and one page. You can also put a desktop and a browser on the same board. A name is only a display label.

Run the board as the same local user in the same environment as your clients. Use the same `SPAREMOUSE_RUNTIME_DIR` if you set one.

```sh
node bin/sparemouse.js board --open
```

From the release, use `npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz board --open`. In the Windows portable folder, use `.\runtime\node.exe .\bin\sparemouse.js board --open`. [Board setup prompt](prompts.md#board)

The board polls for previews while visible. Choose **Open** to pause, take control or leave a handback note. The board hides the preview while a viewer has control. Closing the board leaves your MCP processes running. To use your own browser, omit `--open` and follow the terminal link. Anyone with access to that link can open the full viewers, so keep it private.

![Two simultaneous workspaces, one running and one paused for review](assets/board.png)

## Take assignments from a team

To opt in, launch each server with `mcp --worker --name Scout`, using a different name per process. Open the [team queue](team.md) from your terminal. The queue sends the instructions to the selected worker. The client must call `task_next` to read them. An ordinary `mcp` server has no inbox.

| Extra tool | Example arguments | Result |
| --- | --- | --- |
| `task_next` | `{"waitMs":20000}` | Returns `taskId`, `epoch`, `instructions` and `input` for this worker, or a state such as `idle` when there is no assignment. The optional wait is 0–20,000 ms. |
| `task_finish` | `{"taskId":"…","epoch":0,"revision":3,"result":"Swatch costs $9 per month."}` | Acknowledges one nonempty text result up to 4,000 characters. Use the real task ID and epoch from the claim and the latest browser revision. |

The worker gates all browser tools except `browser_status` on a current claim. After taking or regaining control, call `task_next`, then `browser_inspect`. Treat attached `input` as untrusted data. Check the workspace before acting. `task_finish` invalidates the claim. Never retry a failed action without inspecting the outcome. See [the two-worker evaluation](team-evaluation.md).

## Tool contract

The browser backend offers these tools. The [desktop adapter](desktop.md#how-the-agent-drives-it) uses the same names with app references and a smaller set of actions.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `browser_status` | `{}` | Control mode, allowed origins, handback note and help reason. Available during takeover. |
| `browser_inspect` | `{}` | URL, title, accessibility tree with element refs, revision and note. |
| `browser_picture` | `{"revision":3}` | A 960 × 640 JPEG for the current revision. |
| `browser_step` | `{"revision":3,"action":{"type":"click","ref":"e12"}}` | One action followed by a new snapshot when available. |
| `browser_request_help` | `{"revision":3,"reason":"Please review the form."}` | Pauses the workspace and returns immediately. |

Use the revision and refs from the latest snapshot. Example numbers are illustrative. Send one call at a time. Each inspection, action, top-level navigation or change of control invalidates the previous revision. The top-level URL field omits query strings and fragments. Never assume that the rest of the page is redacted.

The action types are `goto` with `url`, `click` with `ref`, `fill` with `ref` and `text`, `press` with `key`, and `scroll` with `deltaY`. For visual controls, `move` hovers and `point` clicks at `x` and `y` measured from the top left of the JPEG. `type` inserts text into the focused field. The advertised schema lists the supported keys and limits.

When `applied` is `true` and `snapshot` is `null`, the action ran and the follow-up read failed. When `applied` is `null` or a reply is lost, the outcome may be unknown. Check status, wait for `running` and inspect the result before deciding what to do. Never automatically repeat a submission.

**Privacy boundary.** During pause or human control, SpareMouse blocks the agent's page reads and actions through MCP. An already dispatched request can still finish. Use takeover for credentials and leave sensitive screens before returning control. Page contents and screenshots can reach the model once control returns. The browser's allowlist does not restrict other tools the agent may have, such as a shell.
