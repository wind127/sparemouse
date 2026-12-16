# SpareMouse 0.2.0 中文上手指南

先试试一边打字，一边看另一个浏览器筛选工具。演示和链接整理都能独立运行，无需 Docker、模型密钥或登录。要让 AI 按你的要求操作，再接入 Codex。

工作区和总览会根据浏览器的语言显示中文或英文。点击页脚的 **简体中文** 或 **English** 可随时切换。本文同时列出常用按钮的英文名。网页和文件保留原始内容。

## 1. 打开演示

电脑上需要有 Edge、Chrome 或匹配的 Playwright Chromium。任选一种方式启动。

**Windows 11 x64 便携包**　下载 [0.2.0 ZIP](https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0-windows-x64.zip)，右键选择“全部解压”。打开 `SpareMouse` 文件夹，双击 **Start SpareMouse.cmd**。包里已带 Node.js。遇到启动问题可看 [Windows 指南](windows.md)。

**已有 Node.js 22.13 或更高版本**　在终端运行下面的命令。首次下载需要联网。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz
```

保留终端窗口，自己打开它打印的完整链接。**拿到链接的人可以控制工作区。无需把链接发给 AI，也别把它放进截图。**

1. 点击 **开始演示**（Start demo），在左边写一句话。右边的独立浏览器会筛选工具、填写用途并核对三条记录。
2. 试着在填写用途时点 **接管**（Take over），在右边改一处文字，再点 **交还**（Hand back）让演示继续。
3. 完成后点 **下载 CSV**（Download CSV），打开 `kitpick.csv` 查看结果。左边的草稿只在当前页面里，需要保留的文字请另存。

## 2. 把真实链接整理成表

在刚才的页面点 **整理链接**（Link sheet）。每行粘贴一个完整网址，最多 20 个。第一次可以用这两条试试。

```text
https://example.org/
https://example.com/
```

点 **Build sheet**，结束后点 **Download CSV**。打开 `sources.csv`，查看原网址、跳转后的网址、页面标题、首个标题和简介。有空白项时先看 `Status` 列。重新运行会覆盖上一份结果，记得先下载。

浏览器使用临时配置，不带日常登录状态，但会用你电脑的网络。同一批网址允许彼此加载资源。只放可信的网址，避开带密码、访问令牌或私密参数的链接。用完后在启动演示的终端按 **Ctrl+C**。

## 3. 让 Codex 操作另一个浏览器

已有 Codex CLI 时，任选一组命令注册 MCP 服务。Codex 会启动自己的工作区，前面的演示可以关掉。

**Windows 便携包**　在解压后的 `SpareMouse` 文件夹里打开 PowerShell。下面两行会取得本机的绝对路径。

```powershell
$node = (Resolve-Path .\runtime\node.exe).Path
$cli = (Resolve-Path .\bin\sparemouse.js).Path
codex mcp add sparemouse -- $node $cli mcp --name Review
```

**Node.js 版**

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz mcp --name Review
```

用 `codex mcp list` 确认已注册。新开会话后，可以把下面这段话发给 Codex。

> 用 SpareMouse 查看演示目录，选中 Design，然后请我接管来选预算。等我交还后，重新查看页面，告诉我选中了哪些条件。

默认只能访问离线示例。要测试自己的网站，可在注册命令末尾加 `--allow http://localhost:3000`，把地址换成实际的协议、主机和端口。首次指定后会从空白页开始，告诉 Codex 要打开的具体网址。额外资源来源要逐个用 `--allow` 授权。详见 [MCP 配置](mcp.md)。

## 4. 找到 AI 的页面，接管再交还

在自己的终端运行 `watch`，打开名称为 `Review` 的私密链接。Windows 便携包用户在解压目录运行第一条，Node.js 用户运行第二条。

```powershell
.\runtime\node.exe .\bin\sparemouse.js watch
```

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz watch
```

- **Pause** 暂停 AI 新的读取和操作。网页脚本仍可运行，已经发出的请求也可能完成。
- **Take over** 让你直接操作右边的页面。接着上例，点 **Under $15**。
- **Hand back** 交还控制权。确认没有敏感信息留在画面里，可附一句说明，再确认交还。如果 Codex 已结束本轮对话，告诉它继续。

有多个工作区时，把命令末尾的 `watch` 换成 `board`，打开终端给出的看板链接。点 **Open** 进入其中一个工作区。看板能打开所有列出的会话，链接同样要保密。

每个独立的 MCP 服务进程对应一个工作区。若列表为空，确认 Codex 已连接，且终端与 Codex 使用同一系统账户和运行环境。`watch` 不会列出第一步的独立演示。

## 5. 用离线 Linux 桌面写笔记、填表（可选）

这一步需要本机 Docker 支持 Linux 容器。首次构建要联网，运行时容器不接外网，也不挂载你电脑里的文件夹。自动化测试覆盖 Ubuntu x64。Windows 便携包附有构建文件，需自行安装 Docker。

在解压后的 `SpareMouse` 文件夹或 0.2.0 源码根目录运行下面的命令。仅用过 `npx` 的用户先按 [桌面指南](desktop.md) 取得对应源码。

```sh
docker build -t sparemouse-desktop:0.2.0 ./desktop
```

另注册一个桌面服务。Windows 便携包用户在第 3 步的 PowerShell 中运行第一条。如果换了窗口，先重新运行设置 `$node` 和 `$cli` 的两行命令。Node.js 用户运行第二条。

```powershell
codex mcp add sparelinux -- $node $cli mcp --desktop --name Native
```

```sh
codex mcp add sparelinux -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.2.0/sparemouse-0.2.0.tgz mcp --desktop --name Native
```

在 Codex 新会话里请它用 `sparelinux` 写一份发布清单，保存并等你检查。用 `watch` 找到 `Native`，打开后点 **Take over**。

1. 点 **Notes** 打开 Mousepad，或点 **Spreadsheet** 打开 Gnumeric。表格建议逐格输入，用方向键移动，编辑完单元格先按 Enter。
2. 点 **Save in app**，或在右侧输入区按 **Ctrl+S**。保留默认文件名 `Notes.txt` 和 `Sheet.gnumeric`，等保存完成。
3. 在接管状态点 **Notes.txt** 或 **Sheet.csv** 下载，打开副本核对。CSV 只含已保存的第一张表的值，公式原文、格式和其他工作表不会导出。

**先保存，再下载，最后断开 Codex。** 关闭查看页面不会结束桌面，断开 MCP 连接则会清空临时文件。更多限制见 [桌面导出说明](desktop.md#review-and-keep-a-copy) 和 [安全说明](../SECURITY.md)。
