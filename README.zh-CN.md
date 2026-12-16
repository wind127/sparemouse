# <img src="web/mark.svg" width="37" alt=""> SpareMouse

**一台电脑，两个光标。你和 AI 同时工作。**

你在编辑器里写代码，AI 在自己的浏览器或 Linux 桌面里测网页、查资料、填表。它用自己的光标，你继续打字。看到需要修改的地方，点一下接管，改完再交还，AI 就能从原处继续。

**[下载 Windows 便携版](https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1-windows-x64.zip)** · [用 Node 启动](#马上试用) · [试试并行](#两个浏览器一张清单) · [接入 AI](#接入-ai) · [评测数据](docs/evaluation.md) · [English](README.md)

![左侧编辑器持续输入代码，右侧独立浏览器用另一只光标筛选工具、填好三行用途并导出 CSV。](docs/assets/demo.zh-CN.gif)

*实机加速录屏。左侧由测试程序模拟打字，右侧运行内置离线脚本。[观看中文 MP4](https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1-zh-CN.mp4) 或查看 [MCP 接管实测](docs/evaluation.md#a-separate-agent-walkthrough)。*

## 马上试用

**Windows x64** 用户可以直接解压[便携版](https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1-windows-x64.zip)，双击 **Start SpareMouse.cmd**。包内自带 Node.js，使用电脑上已有的 Edge、Chrome 或匹配版本的 Playwright Chromium。

**已安装 Node.js 22.13 或以上版本**，可以在终端运行下面的命令。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1.tgz
```

打开终端打印的私密链接，点 **开始演示**，然后在左侧编辑器里打字。右侧会打开本地示例目录，筛选月费低于 15 美元的设计工具，填入用途，再逐行核对。完成后就能下载 CSV。首次体验无需 Docker、账号或模型密钥。页面底部可以切换中英文。[查看中文上手指南](docs/quickstart.zh-CN.md)

## 两个浏览器，一张清单

**0.3 新增团队队列。** Windows 用户可以直接双击 **Start Team.cmd**。也可以运行下面的命令，打开终端里的私密链接，点 **试试并行演示**。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1.tgz team
```

![两个浏览器同时筛选设计和开发工具，队列等两边完成后，把五行结果合并为一张表。](docs/assets/team.zh-CN.gif)

*两个离线脚本的实机加速录屏。[观看中文 MP4](https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1-team-zh-CN.mp4)。*

暂停其中一个浏览器，另一个会继续。你可以接管、改一条备注，再交还。等两边都完成，就能下载合并后的 CSV。并发上限可设为 1 到 4。

要对比资料，点 **整理链接**，一次粘贴最多 20 个公开网址。每个浏览器独立读取一页，最后[导出一张表](docs/quickstart.zh-CN.md#并行整理网页)。除了标题和摘要，你还能看到哪些链接失败了。即使浏览器没能启动，网址也会保留。主动取消的链接不占行。

**已经在用多个 AI？** 给每个 Agent 启动一个 `mcp --worker` 进程。先让 Scout 查价，核对后点 **交给 Agent**，把选中的文字结果交给 Editor 填表。每个工作区保留自己的浏览器或 Linux 桌面。[中文配置步骤](docs/quickstart.zh-CN.md#6-让两个-agent-接力) · [交接评测](docs/team-evaluation.md)

**真实 AI 跑出来是什么样？** [两位 Codex Agent 的实测记录](docs/team-evaluation.md#two-codex-agents-one-budget)里，Scout 选中了每月 6 美元的设计工具，Editor 选中了每月 8 美元的开发工具。Editor 收到报价后把合计 14 美元写回自己的页面。两个浏览器各自的清单始终独立。

## 适合谁用

| 你在做什么 | 可以交给另一个光标的事 | 你能得到什么 |
| --- | --- | --- |
| 开发和测试网页 | 让编程助手检查本地开发服务器上的表单 | 你继续写代码，随时查看点击和输入过程 |
| 对比资料 | 点 **整理链接**，每行粘贴一个可信网址，最多 20 个 | 包含原网址、最终网址、网页标题、首个一级标题、描述和失败原因的 CSV |
| 复核内容 | 让 Agent 填写测试表单，点 **接管** 修改字段 | 保留当前页面和改动，还能写一句交接说明 |
| 准备版本发布 | 在[离线 Linux 桌面](docs/desktop.md)上用 Mousepad 写检查清单，或用 Gnumeric 填表 | 在会话结束前复核并下载 TXT 或 CSV |
| 让多个 Agent 分工复核 | 给两个 Agent 安排先后任务，或自己检查后再交接 | 只有选中的文字结果会传给下一个 Agent。上游失败时，依赖它的任务不会启动 |

演示和链接整理使用固定脚本。**实际 AI 由你的 MCP 客户端提供**。每个浏览器使用临时配置，不会继承你日常使用的标签页和登录状态。只有可选的 Linux 桌面需要 Docker。

## 接入 AI

以 Codex 为例，先把 SpareMouse 注册为 MCP 服务。下面的命令默认只开放内置示例站点。

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1.tgz mcp --name Review
```

在新的会话中试试这句话。

> 用 SpareMouse 查看工具目录，选择 Code，找两款合计每月不到 20 美元的工具。分别写一句用途，填好后暂停，让我检查。

在你自己的终端运行下面的命令，打开对应工作区的私密链接。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.3.1/sparemouse-0.3.1.tgz watch
```

要测试真实网页，在注册服务的命令末尾加上 `--allow http://localhost:3000`，并替换成实际地址。每个来源需要单独指定，包含协议、主机和端口。指定真实来源后，内置示例站点会关闭。[查看 Codex、Claude Desktop 配置和工具说明](docs/mcp.md)

### 暂停和交接

1. 点 **暂停**。系统拒绝新的 Agent 读取和输入，取消等待中的 MCP 操作，等待当前调用结束。
2. 点 **接管**。你可以在右侧画面中点击、滚动、输入文字。左侧草稿只保留在当前标签页，刷新可能丢失。
3. 点 **交还**。可以告诉 Agent 你改了哪里。旧指令会失效，Agent 需要重新读取页面。

暂停期间，网页脚本和桌面应用仍可能运行，已经发出的请求无法撤销。浏览器共用主机网络，请只开放可信站点。持有私密链接且能访问服务的人可以控制相应工作区，请勿把链接发给 Agent。浏览器模式每个进程支持一个标签页，暂不支持弹窗和长期登录。[安全边界](SECURITY.md)

## 查看已有工作区

在自己的终端里运行 `board`，就能同时查看多个 MCP 会话。点击 **打开** 进入对应工作区。接管期间，总览会隐藏这个工作区的画面。普通 MCP 会话默认不接收队列任务，只有启动时加上 `--worker` 才能被指派。

![设计调研继续运行，另一个 QA 工作区正暂停等待复核。](docs/assets/board.png)

需要原生应用时，先[构建 Linux 镜像](docs/quickstart.zh-CN.md#5-用离线-linux-桌面写笔记填表可选)，再用 `mcp --desktop` 启动。容器有独立的显示环境和剪贴板，不接外网，不挂载主机目录。接管后点击 **在应用里保存**，再下载 **Notes.txt** 或首张工作表的 **Sheet.csv**。退出会话时临时文件会随容器一起清除。

## 怎样验证没有打断输入

0.3.0 在 Windows 上的 10 轮双端评测全部通过。独立测试浏览器模拟输入 2,963 个字符，内容逐字一致，编辑器失焦 0 次。任务浏览器核对了 30 行结果。测试程序还故意移走一次焦点，确认能发现丢字。

Windows 同时进行了 345 秒被动观测。7,367 次采样中，前台窗口、鼠标位置和剪贴板序号均未观察到变化。采样可能漏掉短暂变化。另一次跨工作区测试中，浏览器把 9 美元报价交给 Gnumeric，人工修改数量后，浏览器收到了重新计算的金额。[输入评测与原始数据](docs/evaluation.md) · [交接和内存实测](docs/team-evaluation.md)

## 从源码运行

```sh
git clone https://github.com/wind127/sparemouse.git
cd sparemouse
npm ci
npm run browser:install
npm run doctor
npm start
```

已有可用浏览器时可跳过安装浏览器的步骤。按 Ctrl+C 退出。用 `npm test` 跑回归测试，用 `npm run eval` 复现评测。

[调研依据](docs/research.md) · [设计说明](docs/design.md) · [路线图](docs/roadmap.md) · [参与贡献](CONTRIBUTING.md) · [MIT 许可](LICENSE)
