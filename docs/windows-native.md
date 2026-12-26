# Windows Direct · Share one open window

[中文指南](#中文指南) · [Trust boundaries](../SECURITY.md#optional-windows-host-window) · [Cua Driver SDK](https://cua.ai/docs/cua-driver/guides/use-the-sdk)

**Experimental, from the current source checkout.** Keep working in your editor while an agent reviews a draft in an open Windows app. You pick the window, see the controls the agent reads and decide when to take over. The app uses your real files and signed-in account. **It can take focus.** SpareMouse does not monitor foreground changes.

## What you control

| When you want to… | How it works |
| --- | --- |
| Share just enough information | Choose one window in the private viewer. Start with controls only. Input and images require separate approval. |
| Fix something yourself | Take over the same window. New agent reads and writes stop and the preview clears. Hand back with an optional note. The agent must inspect the updated controls again. |
| Check an uncertain click | Use the returned snapshot or ask for another read. If a new tab already opened, a second click would open yet another one. SpareMouse never automatically repeats the action. |

**Cua Driver** reads the control tree and performs window-scoped background actions. **SpareMouse** calls the embedded SDK directly, scopes the five MCP tools to your grant and manages the viewer, board and handoff. The normal path is one inspection, one action using the latest SDK token, then one readback. There is no extra control snapshot before dispatch. SDK tokens stay in a separate process.

## Set up

Use a normal interactive Windows session on x64 or ARM64, Node.js 22.13+ and the source checkout containing this feature. The 0.4.1 portable ZIP and published 0.4.2 npm package predate this Direct implementation. You need neither Docker nor a separate Cua MCP server.

Run in PowerShell from the repository root. The second command installs the pinned Cua Driver 0.86.0 and Koffi 3.5.1 dependencies in the private `windows` package. Ordinary browser installs do not download these native libraries.

```powershell
npm ci --ignore-scripts
npm run windows:install
$node = (Get-Command node.exe).Source
$cli = (Resolve-Path .\bin\sparemouse.js).Path
```

### Codex MCP examples

In the same PowerShell session, register one stdio server. If you already have a Direct registration pointing at this checkout, reuse it.

```powershell
codex mcp add sparemouse-windows-direct -- "$node" "$cli" mcp --windows --name Windows-Direct
```

**Upgrading an existing registration** · `mcp --windows` now runs Direct, even when no mode was specified before. `--mode direct` still works. An explicit `--mode strict` fails at startup. To use Direct, omit that argument pair and reconnect. Review the focus risk before authorizing a window. The server starts with no grant.

Start a new Codex session and ask for `windows_status` on `sparemouse-windows-direct`. The `windowsMode` value is always `direct`. The separate `mode` field tracks control state and starts at `paused`. After authorization the status includes the following fields.

```json
{"backend":"windows","delivery":"background","mode":"running","windowsMode":"direct"}
```

Other stdio clients can use the same Node and script paths. `mcp --windows` cannot be combined with `--allow`, `--desktop`, `--worker` or `--open`.

## Authorize and supervise

1. Open a disposable test document yourself. Keep its window open and **not minimized**. Switch to another application.
2. Run `node bin/sparemouse.js watch` from this checkout. Open the private Windows link yourself. Keep it out of chat, terminal transcripts and screenshots. A private `board` link also gives operator access.
3. Select **List windows** and choose the exact application, title and process. The list expires after 60 seconds. No app is selected for you. The agent never gets this list. Leave both boxes off for text-only inspection, or enable clicks and typing or images individually. Choose **Share selected window**. Changing the grant requires a new server session.
4. Ask your agent to inspect and describe the controls. Images update on inspections and actions only, when enabled and available. For an input test with a blank disposable document and input enabled, try the prompt below. A fill replaces the **entire** field.
5. Click **Take over**, wait for **Your turn**, then edit directly in the Windows app. Return to the viewer, leave an optional note and click **Hand back**. The same grant remains in effect. The agent must inspect again because old revisions and refs have expired.
6. **Revoke access** ends this grant. A new MCP connection starts without a grant. Closing the viewer tab alone leaves the grant active. Stopping the MCP process releases the window and leaves the app open.

### Try the handoff in Notepad

Open a disposable blank Notepad document yourself. Share only its window, enable input and leave images off. Keep the window visible in the background. Send the prompts one at a time in the same Codex session. Watch for any focus change yourself. Stop if the target or state is unclear.

**1. Write once in the background.** Keep typing in a separate scratch editor if you want to check for disruption.

```text
Use only sparemouse-windows-direct. Call windows_status first. Proceed only with direct, background and running. Inspect the approved Notepad window. Only if the single editor is verifiably empty and supports type, type “SM-01” once without the quotes. Check the returned snapshot. Report the effect and observed text separately. Never retry, save, activate the window or switch tools.
```

**2. Check control.** Click **Take over** and wait for **Your turn**.

```text
Use only sparemouse-windows-direct. Call windows_status once and report mode. I expect human. Stop there without inspecting, capturing or editing the window or trying to resume.
```

**3. Test a fresh read.** In Notepad, add a short random line. Keep it out of chat and the handback note. Switch away from Notepad, then click **Hand back**.

```text
Use only sparemouse-windows-direct. Check windows_status for direct, background and running. Discard all old references. Inspect the shared Notepad window again and quote both lines exactly as observed. If the text is unavailable, say so. Do not guess, type, click or save.
```

Compare the second line yourself. A missing text value cannot prove that a document is empty. If Notepad withholds text, leave the check unverified. Revoke the grant when done.

## What is enforced

- Each connection binds to one visible, non-minimized window. An OS mutex prevents a second cooperating SpareMouse process from claiming the same window. SpareMouse checks the owner, process start time and window destruction events to detect reused handles. Switching tabs or documents inside the window can expose new content under the same grant. Closing and reopening a window requires a new connection and grant.
- Only actions advertised for the latest control refs are available. Every action requests `delivery_mode=background` for one explicit window. There is no foreground fallback, launch, restore, raw key, desktop capture, coordinate or clipboard tool. An expired token cannot fall back to a control index or position.
- A change in focus or title alone does not pause Direct. Support depends on the app and its controls. [WPF controls can move focus](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/rust/crates/platform-windows/src/uia/fg_bypass.rs#L89-L97). Pause or take over before editing the same window.
- Control snapshots can contain private data. Images are off by default. SpareMouse discards composited or invalid captures and withholds images when it detects protected fields or a truncated or degraded control tree. During pause or takeover, new observations and input are blocked, and the preview is cleared. Already delivered data and actions cannot be recalled. No other client, shell or operator is constrained by this protocol.
- Compatibility depends on the app's UI Automation controls. Direct can expose actions on links inside the window. Browser workspace origin limits do not apply. SpareMouse withholds text and actions for detected password fields and their children. Avoid credential, payment and sensitive windows even with images off. Choose disposable documents and take over before editing.

## Windows MCP tools

| Tool | Contract |
| --- | --- |
| `windows_status` | `windowsMode` (`direct`), control state (`mode`), reason and handback note. Available without an approved window. |
| `windows_inspect` | Title, controls, a fresh revision and whether an image is available. No raw driver tokens. |
| `windows_picture` | The approved image for exactly that revision, if available. |
| `windows_step` | One `click`, `fill` or `type` using the latest revision and a control ref. `type` requests insertion and can land at the beginning. Inspect the result. |
| `windows_request_help` | Ask the operator to review something and pause until the operator allows access again. |

For example, after reading the actual revision and ref, a fill request has this shape.

```json
{"revision": 2, "action": {"type": "fill", "ref": "w1", "text": "Hello SpareMouse"}}
```

### Reading a step result

| Question | What to check |
| --- | --- |
| What did the driver report? | `effect: "confirmed"` gives `applied: true`. An unconfirmed write (`applied: null`) may have taken effect. **Never automatically repeat an uncertain click, fill or type.** |
| Did the task succeed? | Check the specific expected change in `snapshot`. A failed readback has its own `observationError`. While `mode` is `running`, use `windows_inspect` to check delayed updates. |
| Did focus change? | Measure foreground and keyboard focus independently. Even a completed task with no pauses can have taken focus. |

With evidence of background delivery, Direct allows readback after `unverifiable`, `partial` or `suspected_noop`. If the driver explicitly rejects an expired or changed control before execution, Direct reports `refused` and asks for a new inspection. Discard the old refs.

Other refusals, missing background evidence or generic driver errors pause work for operator review. An error alone gives no assurance that nothing ran. Loss of the window instance invalidates the grant. A driver crash ends the session. Check `windows_status` and the app before proceeding.

## Verification

`npm test` uses disposable headless browsers and simulated native controls. With the optional SDK installed on Windows it also verifies MCP startup without granting access. It never opens Calculator or Notepad.

Run `node --test test/windows-notepad.test.js` for the simulated two-tab task. When the UI updates immediately, the test requires one click, one text insertion and three snapshots. It also delays the tab update to verify that the agent can check again without clicking twice. These are SDK call counts in a test fixture. They cannot establish real-world speed or focus behavior.

The separate [Windows background workflow](https://github.com/wind127/sparemouse/actions/workflows/windows-native.yml) runs real apps and an independent observer on disposable Windows 11 ARM64 and Windows Server 2025 x64 runners. It clicks `7 + 8 =` and reads back `15` from Calculator. In Notepad it inserts `Hello 你好` and replaces the contents with `SpareMouse 后台输入 17 × 23 = 391`. The observer checks both texts with `WM_GETTEXT`. A change in foreground window, keyboard focus, pointer position or clipboard sequence fails the test.

The classic Calculator can emit a brief foreground notification even when periodic focus samples are unchanged. The independent observer counts such events as interference. For a separate new-tab and draft-preservation test, see `docs/windows-ab.md` in the source checkout. No viewer URL, user document or window image belongs in a test log.

## 中文指南

**你选一个窗口，AI 在后台帮你做事。** 例如，你继续在编辑器里工作，让 AI 检查记事本里的测试草稿。你可以只授权读取控件，关掉输入和截图。想自己改一处时就接管，改完交还，AI 必须重新读取才可继续。

**Cua Driver** 负责读取控件和执行后台动作。**SpareMouse** 直接调用内嵌 SDK，负责窗口授权、私有看板、接管交还以及五个 MCP 工具。正常步骤是读取一次、使用最新控件令牌派发一次、再回读一次。动作前无须额外读取控件树，原始令牌只留在私有进程。

**Windows Direct 是当前源码中的实验功能。** 0.4.1 便携包和已发布的 0.4.2 npm 包早于这次实现。应用会使用本机真实文件和登录状态，也可能自行弹窗或获取焦点。SpareMouse 不持续监测前台切换，焦点或标题变化本身不会触发暂停。

### 连接和授权

在普通权限的 Windows x64 或 ARM64 交互桌面中安装 Node.js 22.13 或更高版本。进入源码根目录，在同一个 PowerShell 窗口运行[安装命令](#set-up)和 [Codex 注册命令](#codex-mcp-examples)。无需另启 Cua MCP 服务。启动参数不能与 `--allow`、`--desktop`、`--worker` 或 `--open` 混用。

**升级已有配置**　`mcp --windows` 现在直接使用 Direct，省略模式参数的旧配置也会采用这个行为。原有 `--mode direct` 仍可用。显式指定 `--mode strict` 会在启动时报错。决定使用 Direct 后，去掉这对参数，重新连接并授权。已有指向当前源码的 Direct 服务可以沿用。

1. 新开 Codex 会话，指定 `sparemouse-windows-direct` 调用 `windows_status`。确认 `windowsMode` 为 `direct`。`mode` 表示运行状态，未授权时为 `paused`。自己打开一份专用空白文档，切回其他窗口，保持目标应用未最小化。
2. 在项目目录运行 `node bin/sparemouse.js watch`，自己打开对应的私密链接。不要发到聊天里。点击 **获取窗口**，核对应用、标题和进程。列表 60 秒后失效。
3. 默认只允许读取控件。按需勾选 **允许点击控件和输入文字** 或 **同时共享窗口截图**，再点 **授权所选窗口**。截图也会显示在私有看板中。不要共享密码、付款或敏感业务窗口。
4. 请 Agent 调用 `windows_inspect` 查看控件。若已授权输入，可在专用空白文档中试写一句话。`fill` 会替换整个字段或文档，`type` 的插入位置取决于应用。画面随 Agent 的读取和操作更新。
5. 点击 **接管**，等到 **由你操作** 后直接编辑真实窗口。完成后切回查看页，按需填写说明，点 **交还**。原窗口授权仍有效，旧 `revision` 和 `ref` 均失效，Agent 必须重新读取。
6. 点击 **撤销授权** 或断开 MCP 连接结束共享。仅关闭查看页不会撤销授权。更换窗口或修改权限需要新建连接并重新授权。

### 用记事本实测后台操作、接管和交还

自己打开一份专用的空白记事本文档，只授权这个窗口，允许输入，关闭截图。让记事本留在后台，保持未最小化。在同一个 Codex 会话中逐条发送下列指令。目标或状态不明就停止。

**1. 后台写入一次**　你可以同时在另一个临时编辑器里打字，亲自观察焦点有没有变化。

```text
只用 sparemouse-windows-direct。先调用 windows_status，确认 windowsMode=direct、delivery=background、mode=running。用 windows_inspect 读取授权的记事本。仅在唯一的正文编辑区明确为空且支持 type 时，用最新引用通过 windows_step 一次输入 SM-01。查看返回的快照，分别报告驱动 effect 和实际读到的文字。禁止重试、保存、激活窗口或换工具。
```

**2. 检查接管**　在查看页点「接管」，等显示「由你操作」再发送。

```text
只用 sparemouse-windows-direct。仅调用一次 windows_status，报告 mode 是否为 human，然后停止。不要读取窗口、截图、输入或尝试恢复。
```

**3. 验证交还后重新读取**　在记事本里手动加一行随机短句，不发到聊天，也不写进交还备注。切回查看页，点「交还」再发送。

```text
只用 sparemouse-windows-direct。先用 windows_status 确认 direct、background 和 running。丢弃接管前的引用，重新调用 windows_inspect，逐字读出记事本现在的两行内容。读不到正文就说未验证，不要猜测、输入、点击或保存。
```

自行比对第二行。如果记事本未提供正文值，就无法凭该字段判断文档为空或验证内容。测试结束后在查看页撤销授权。

### 安全边界和结果核对

授权范围是整个窗口实例，切换标签页、文档后，新内容也在授权范围内。两个 SpareMouse 连接不能同时占用同一窗口。SpareMouse 核对窗口归属、进程启动时间和窗口销毁事件，只对指定窗口请求后台操作，不启动、激活或还原窗口，不提供全局键鼠、前台回退或坐标替代。

Direct 可能允许点击窗口内的网页链接。浏览器工作区的站点限制不适用于本机窗口。已识别的密码字段及其子控件会隐藏文字、禁用操作。检测到受保护字段、控件树被截断或降级时，即使已授权截图，也不返回该次图片。其他控件文字和截图可能进入模型日志。不要共享含有敏感内容的窗口。

暂停和接管会阻止新的读写并清除预览。请核对应用，让目标窗口回到后台后再点 **继续**。撤销授权不会关闭应用，也无法撤回已发出的动作。这些限制只适用于当前连接。

| 问题 | 核对方法 |
| --- | --- |
| 驱动返回了什么？ | `effect` 和 `applied` 描述驱动报告的结果。`applied: null` 表示效果未确认，动作可能已经生效。**不要自动重发结果不明的点击或文字输入。** |
| 任务是否完成？ | 即使 `applied: true`，也要检查 `snapshot` 中的目标状态。回读失败会单独返回 `observationError`。界面更新有延迟时，可在 `mode` 为 `running` 时调用 `windows_inspect` 只读复查。 |
| 焦点是否变化？ | 驱动确认和会话未暂停都不能证明焦点没变。需要单独测量前台窗口和键盘焦点。 |

有后台投递证据时，Direct 允许在 `unverifiable`、`partial` 或 `suspected_noop` 后回读。若驱动明确表示控件过期或变化且操作未执行，Direct 返回 `refused`，请重新读取并使用新引用。

其他拒绝、后台投递证据缺失或驱动通用错误会暂停会话，等待人工检查。通用错误不足以证明操作未执行。窗口实例失效后，原授权作废。驱动崩溃会终止会话。请先核对 `windows_status` 和应用实际状态。

### 如何验证

运行 `node --test test/windows-notepad.test.js` 可模拟记事本新建标签、写入《等风》的过程。界面及时刷新时，测试要求只点击一次、输入一次，初始读取和两次动作后回读共用三次快照。若标签页延迟出现，只增加读取次数，不重复点击。模拟结果不能推断真机速度或焦点变化。

[Windows 工作流](https://github.com/wind127/sparemouse/actions/workflows/windows-native.yml)在一次性 Windows 11 ARM64 和 Windows Server 2025 x64 环境中测试计算器和记事本。独立观察程序会记录前台事件、键盘焦点、鼠标位置和剪贴板序号。另有记事本双标签真机验收脚本，检查新页全文和原草稿是否完好，隔离条件及运行命令见源码中的 `docs/windows-ab.md`。
