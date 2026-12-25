# Windows background control

[中文指南](#中文指南) · [Trust boundaries](../SECURITY.md#optional-windows-host-window) · [Cua Driver SDK](https://cua.ai/docs/cua-driver/guides/use-the-sdk)

**Experimental, from source.** Give your agent access to one already-open Windows window while you work in another. This uses the real application and its files. The default browser and the offline Linux desktop still run separately. The v0.4.0 release archives predate this mode.

## Set up

Use a normal interactive Windows session on x64 or ARM64, Node.js 22.13+ and a current source checkout. Docker and a separate Cua executable are unnecessary.

Run in PowerShell from the repository root. The second command installs the pinned Cua Driver 0.86.0 and Koffi 3.5.1 dependencies in the private `windows` package. Ordinary browser installs do not download these native libraries.

```powershell
npm ci --ignore-scripts
npm run windows:install
$cli = (Resolve-Path .\bin\sparemouse.js).Path
codex mcp add sparemouse-windows -- node "$cli" mcp --windows --name Windows
```

The last command registers a separate Codex MCP server. Other stdio clients can use `node` with the absolute CLI path and `mcp --windows`. Use a new client session. Ask for `windows_status` to start the connection. Do not combine this mode with `--allow`, `--desktop`, `--worker` or `--open`.

## Authorize and supervise

1. Open a disposable test document yourself. Keep its window open and **not minimized**. Switch to another application.
2. Run `node bin/sparemouse.js watch` from this checkout. Open the private Windows link yourself. Keep it out of chat, terminal transcripts and screenshots. A private `board` link also gives operator access.
3. Select **List windows** and choose the exact application, title and process. The list expires after 60 seconds. No app is selected for you. The agent never gets this list. Leave both boxes off for text-only inspection, or enable clicks and typing or images individually. Choose **Share selected window**. Changing the grant requires a new server session.
4. Ask your agent to inspect and describe the controls. For a write test, enable input on a blank document and ask it to fill the editor once with `Hello SpareMouse`. A fill replaces the **entire** field. Check the result in the app. Images update on inspections and actions only, when enabled and available.
5. Click **Take over**, wait for **Your turn**, then edit directly in the Windows app. Return to the viewer, leave an optional note and click **Hand back**. The agent must inspect again. An agent that ended its turn may need another message.
6. **Revoke access** ends this grant. A new MCP connection starts without a grant. Closing the viewer tab alone leaves the grant active. Stopping the MCP process releases the window and leaves the app open.

## What is enforced

- One window per connection. An OS mutex prevents a second cooperating SpareMouse process from claiming the same window. The bridge checks process start time, window owner and visibility. It refuses active, hidden, disabled or minimized windows and checks for owned dialogs. A foreground or visibility conflict pauses the workspace. Restore the window yourself if appropriate, leave it behind another window, then resume.
- Only control references returned by an inspection can be used. The driver rechecks the window title and control before dispatch and sends a single window-scoped action with `delivery_mode=background`. There is no foreground fallback, launch, restore, raw key, desktop capture, coordinate or clipboard tool. If the result lacks evidence of background delivery, the session pauses for review.
- An app can still activate itself or open dialogs. The worker samples the target during use and also listens for Windows foreground events. A brief event for the target stops new work until you review the app and resume. Monitoring cannot guarantee detection of every focus change.
- Control snapshots can contain private data. Images are off by default. Composited or invalid captures are discarded. During pause or takeover, new observations and input are blocked, and the preview is cleared. Already delivered data and actions cannot be recalled. No other client, shell or operator is constrained by this protocol.
- Compatibility depends on each UI Automation control. Standard buttons, text edits and some document controls are supported. Unknown controls, protected fields, title-bar controls and many custom-drawn surfaces have no actions. Recognized WPF hosts (`HwndWrapper`) and windows whose class cannot be identified stay read-only because [WPF controls may move focus](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/rust/crates/platform-windows/src/uia/fg_bypass.rs#L89-L97). Real files and signed-in accounts are **shared**. Prefer disposable documents. Avoid other automation or edits in the same window.

## Windows MCP tools

| Tool | Contract |
| --- | --- |
| `windows_status` | Mode, reason and handback note. Available without an approved window. |
| `windows_inspect` | Title, controls, a fresh revision and whether an image is available. No raw driver tokens. |
| `windows_picture` | The approved image for exactly that revision, if available. |
| `windows_step` | One `click`, `fill` or `type` using the latest revision and a control ref. `type` requests insertion and can land at the beginning. Inspect the result. |
| `windows_request_help` | Ask the operator to review something and pause until the operator allows access again. |

For example, after reading the actual revision and ref, a fill request has this shape.

```json
{"revision": 2, "action": {"type": "fill", "ref": "w1", "text": "Hello SpareMouse"}}
```

A confirmed delivery can still lack a follow-up snapshot. An unverified click can also have succeeded. When `applied` is null, check the application before deciding what to do. Never repeat an uncertain write automatically. On interruption, refusal, partial delivery or an unknown outcome, check status and review the result before resuming. A driver crash ends the session.

## Verification

`npm test` uses disposable headless browsers and simulated native controls. It never opens Calculator or Notepad. The separate [Windows background workflow](https://github.com/wind127/sparemouse/actions/workflows/windows-native.yml) runs the real stdio server and native SDK against inbox apps on disposable Windows 11 ARM64 and Windows Server 2025 x64 runners.

The test starts the apps and a separate observer on those runners before measuring. It clicks `7 + 8 =` and reads back `15` from Calculator. In Notepad it inserts `Hello 你好` and replaces the contents with `SpareMouse 后台输入 17 × 23 = 391`. The observer independently checks both texts with `WM_GETTEXT`. A change in foreground window, keyboard focus, pointer position or clipboard sequence fails the test.

The classic Calculator can emit a foreground notification on the first click even when the observer sees no focus change. In that case the test requires SpareMouse to pause. Only the isolated test harness simulates an operator handback after independent checks. It verifies that the first digit landed exactly once. The Windows 11 tests require zero foreground notifications. No viewer URL, user document or window image belongs in a test log.

## 中文指南

**实验功能，需使用当前源码。** 让 Agent 通过 Cua Driver 操作一个已打开的 Windows 窗口。它会直接接触本机应用、真实文件和登录状态。原来的浏览器和 Linux 桌面模式不受影响。v0.4.0 的发布包尚未包含此功能。

在普通权限的 Windows 交互桌面中安装 Node.js 22.13 或更高版本。进入源码根目录，按[安装步骤](#set-up)运行 PowerShell 命令。无需 Docker 或另装 Cua 可执行文件。最后一条命令会为 Codex 注册独立的 MCP 服务。

1. 新建 Codex 会话，请它调用 `windows_status`。此时没有窗口授权。自己打开一份专用空白文档，切回其他窗口，保持目标应用未最小化。
2. 在项目目录运行 `node bin/sparemouse.js watch`，自己打开对应的私密链接。不要发到聊天里。点击 **获取窗口**，核对应用、标题和进程。列表 60 秒后失效。
3. 默认只允许读取控件。按需勾选 **允许点击按钮和输入文字** 或 **同时共享窗口截图**，再点 **授权所选窗口**。截图也会显示在私有看板中。不要共享密码、付款或敏感业务窗口。
4. 请 Agent 调用 `windows_inspect` 查看控件。若已授权输入，可在专用空白文档中试写一句话。`fill` 会替换整个字段或文档，`type` 的插入位置取决于应用。画面随 Agent 的读取和操作更新。
5. 点击 **接管**，等到 **由你操作** 后直接编辑真实窗口。完成后切回查看页，按需填写说明，点 **交还**。Agent 需要重新读取。如果它的上一轮对话已结束，请发一条消息让它继续。
6. 点击 **撤销授权** 或断开 MCP 连接结束共享。仅关闭查看页不会撤销授权。更换窗口需要新会话。撤销不会关闭应用或撤回已发出的动作。

仅支持经核实的后台控件，不自动启动、激活或还原窗口，不提供全局键鼠和前台回退。部分 WPF 控件在收到指令后会自行获取焦点，因此已识别的 WPF 窗口和无法识别窗口类的应用仅开放读取。其他应用本身仍可能弹窗或短暂抢焦点。

目标窗口被激活、最小化、不可用或在输入前更改标题时，会话会暂停，等待你核对并恢复。即使只有短暂的前台事件，也需要人工确认。已发出的动作无法撤回，截图失败和操作失败可能分别发生。结果不明时请先回读，禁止盲目重发。限制只适用于当前 SpareMouse 连接，不限制其他工具或用户直接操作。

[独立实测](https://github.com/wind127/sparemouse/actions/workflows/windows-native.yml)在一次性 Windows 11 ARM64 和 Windows Server 2025 x64 环境中执行。计算器按键后回读 `7 + 8 = 15`，记事本先插入再替换中英文内容，由独立程序逐字核对。测试同时监测前台窗口、键盘焦点、鼠标位置和剪贴板序号。旧版计算器的首次点击可能发出短暂的前台事件。测试要求此时立即暂停，仅在独立校验通过后才模拟人工交还。正式程序不会自动交还。
