# Windows Direct · 记事本双标签验收

一个值得检验的场景是把新内容写到另一个标签页，同时保留用户未保存的草稿。测试授权一个记事本窗口，允许输入并关闭截图。Agent 通过 MCP 点击一次新建标签，确认新页为空后写入《等风》。独立观察程序再检查原稿和新页全文，记录整个过程中桌面的变化。

Use a **fresh GitHub-hosted Windows 11 VM for each trial**. Never set hosted-runner flags on a personal desktop. The optional tab test uses an in-memory MCP client with the real private Cua Driver worker. The [Windows workflow](../.github/workflows/windows-native.yml) separately checks Calculator and Notepad over stdio. Only the isolated harness creates an app and an observer console.

## Local checks · 本机模拟

下面的命令使用真实的 MCP 接口和 WindowsDriver，注入模拟 SDK。它不启动记事本。控件及时刷新时，SDK 共读取三次快照，分别为初始读取、点击后回读、输入后回读。两次动作各派发一次。测试还覆盖刷新延迟、后台拒绝和证据不足时停止写入。

```powershell
node --test test/windows-notepad.test.js
```

## Hosted runners · 真机复现

下面是可选的 GitHub Actions 作业示例，放在 `jobs` 下。每轮使用全新 `windows-11-arm` 虚拟机。不要在个人电脑上设置 `GITHUB_ACTIONS` 或 `RUNNER_ENVIRONMENT`。原工作流不会自动运行这个双标签场景。

```yaml
notepad-tabs:
  runs-on: windows-11-arm
  timeout-minutes: 8
  permissions:
    contents: read
  strategy:
    fail-fast: false
    matrix:
      trial: [1, 2, 3]
  steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
      with:
        persist-credentials: false
    - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce
      with:
        node-version: 24
        architecture: arm64
    - run: npm ci --ignore-scripts
    - run: npm run windows:install
    - name: Direct / ${{ matrix.trial }}
      env:
        SPAREMOUSE_INBOX: modern
        SPAREMOUSE_OS_SMOKE: '1'
      run: python -I -B -X utf8 test/windows-notepad.py
```

脚本只接受新建的空白测试文件。确认前台属于其他应用、目标未最小化后，观察程序向原编辑器写入未保存的测试草稿 `SpareMouse unsaved fixture 17 × 23`。脚本通过私有面板使用的命令选窗，再通过 MCP 派发点击。执行文字输入前要满足三项条件。

1. 快照完整，标签由 1 增至 2，原标签仍在，新增标签已选中。
2. 独立观察程序能区分两个编辑器，并读到新页为空且原稿未变。
3. 最新快照提供新编辑区的控件引用，窗口授权仍有效。

界面刷新延迟时，最多补做 3 次只读检查。证据不足或会话暂停即停止写入。脚本不会自动交还或重发动作。

## Evidence · 结果判读

每轮保留末尾单行 JSON 统计。只对比 `osBuild`、`notepad`、`sdkVersion` 和运行镜像相同的轮次。缺少统计的环境故障单列为未验证。实际验证成功率为 `taskVerified` 为真的轮次除以同版本全部有记录的轮次，包括中途失败。将各轮 JSON 单独汇集到 `trials.jsonl` 后，可运行以下 PowerShell 命令。

```powershell
$rows = Get-Content -LiteralPath .\trials.jsonl -Encoding utf8 | ConvertFrom-Json
$rows | Group-Object osBuild,notepad,sdkVersion | ForEach-Object {
  $verified = @($_.Group | Where-Object taskVerified).Count
  [pscustomobject]@{ Group = $_.Name; Trials = $_.Count; Verified = $verified; Rate = $verified / $_.Count }
}
$rows | Where-Object failure | Group-Object failure | Select-Object Name,Count
```

| Evidence | 记录范围 |
| --- | --- |
| `effects`, `sdk` | 驱动返回和实际 SDK 快照、点击、输入、替换调用次数。未确认的动作也可能已经生效。 |
| `mode`, `pauses`, `handbacks`, `elapsedMs`, `failure` | 运行状态、授权后暂停及交还次数、首次读取至最后 MCP 结果的毫秒数、未通过的阶段。 |
| `initialTabs`, `finalTabs`, `originalUnchanged`, `exactPoem`, `fixtureUnsaved` | 标签数量、独立 WM_GETTEXT 逐字核对原稿及全文（仅统一换行）、测试文件大小和修改时间未变且目录无新文件。无法证明其他位置无保存，`otherFileSaves` 为未验证。 |
| `foregroundEvents`, `targetEvents`, `changedSamples`, `samples` | 独立 WinEvent 前台通知总数、目标通知数，以及前台窗口、键盘焦点、指针、剪贴板序号偏离基线的采样次数和总样本数。采样可能遗漏瞬时变化。 |

独立的计算器测试会分别输出驱动结果、数字回读、MCP 测试进程退出码、前台事件和采样变化。即使结果等于 15，只要观察程序检测到前台事件或采样偏离，桌面干扰检查就会失败。经典计算器的首次点击可能触发短暂前台事件。

Treat missing values and `null` as unverified. Report delivery, verified task completion and focus changes separately. A run can miss brief focus changes even when the sample differences and pause count are zero.
