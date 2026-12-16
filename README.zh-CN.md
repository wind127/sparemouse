# <img src="web/mark.svg" width="37" alt=""> SpareMouse

**一台电脑，两个光标。你和 AI 同时工作。**

你在编辑器里写代码，AI 在独立浏览器里测网页、查资料、填表。想改一个字段时，点一下接管。改完交还，AI 可以从同一页继续。

**[下载 Windows 便携版](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0-windows-x64.zip)** · [用 Node 启动](#马上试用) · [接入 AI](#接入-ai) · [评测数据](docs/evaluation.md) · [English](README.md)

![左侧编辑器持续输入代码，右侧独立浏览器用另一只光标筛选工具、填好三行用途并导出 CSV。](docs/assets/demo.gif)

*实机加速录屏。左侧由测试程序模拟打字，右侧运行内置离线脚本。[观看 MP4](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.mp4) 或查看 [MCP 接管实测](docs/evaluation.md#a-separate-agent-walkthrough)。*

## 马上试用

**Windows x64** 用户可以直接解压[便携版](https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0-windows-x64.zip)，双击 **Start SpareMouse.cmd**。包内自带 Node.js，使用电脑上已有的 Edge、Chrome 或匹配版本的 Playwright Chromium。

**已安装 Node.js 22.13 或以上版本**，可以在终端运行下面的命令。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz
```

打开终端打印的私密链接，点 **Start demo**，然后在左侧编辑器里打字。右侧会打开本地示例目录，筛选每月不到 15 美元的设计工具，填入用途，再逐行核对。等它完成后就能下载 CSV。首次体验无需 Docker、账号或模型密钥。

## 适合谁用

| 你在做什么 | 可以交给另一个浏览器的事 | 你能得到什么 |
| --- | --- | --- |
| 开发和测试网页 | 让编程助手检查本地开发服务器上的表单 | 你继续写代码，随时查看点击和输入过程 |
| 对比资料 | 点 **Link sheet**，每行粘贴一个可信网址，最多 20 个 | 包含原网址、最终网址、网页标题、首个一级标题、描述和失败原因的 CSV |
| 复核内容 | 让 Agent 填写测试表单，点 **Take over** 修改字段 | 保留当前页面和改动，还能写一句交接说明 |
| 同时带多个 Agent 工作 | 给每个 MCP 进程命名，用 `board` 打开[工作区总览](docs/mcp.md#watch-several-agents) | 浏览器资料彼此独立，暂停一个不影响另一个 |

演示和链接整理使用固定脚本。**实际 AI 由你的 MCP 客户端提供**。每个工作区使用临时浏览器配置，不会继承日常浏览器里的标签页和登录状态。

## 接入 AI

以 Codex 为例，先把 SpareMouse 注册为 MCP 服务。下面的命令默认只开放内置示例站点。

```sh
codex mcp add sparemouse -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz mcp --name Review
```

在新的会话中试试这句话。

> 用 SpareMouse 查看工具目录，选择 Code，找两款合计每月不到 20 美元的工具。分别写一句用途，填好后暂停，让我检查。

在你自己的终端运行下面的命令，打开对应工作区的私密链接。

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.1.0/sparemouse-0.1.0.tgz watch
```

要测试真实网页，在注册服务的命令末尾加上 `--allow http://localhost:3000`，并替换成实际地址。每个来源需要单独指定，包含协议、主机和端口。指定真实来源后，内置示例站点会关闭。[查看 Codex、Claude Desktop 配置和工具说明](docs/mcp.md)

### 暂停和交接

1. 点 **Pause** 暂停。系统拒绝新的 Agent 读取和输入，取消等待中的 MCP 操作，等待当前调用结束。
2. 点 **Take over** 接管。你可以在右侧画面中点击、滚动、输入文字。左侧草稿只保留在当前标签页，刷新可能丢失。
3. 点 **Hand back** 交还。可以告诉 Agent 你改了哪里。旧指令会失效，Agent 需要重新读取页面。

暂停期间，网站自己的脚本仍可能运行，已经发出的请求无法撤销。工作区共用主机网络，请只开放可信站点。持有私密链接且能访问服务的人可以控制相应工作区，请勿把链接发给 Agent。当前每个进程支持一个浏览器标签页，暂不支持原生桌面软件、弹窗、文件传输和长期登录。[安全边界](SECURITY.md)

## 怎样验证没有打断输入

Windows 上的 10 轮双端评测全部通过。独立测试浏览器模拟输入 3,078 个字符，内容逐字一致，编辑器失焦 0 次。任务浏览器核对了 30 行结果。测试程序还故意移走一次焦点，验证它能发现丢字。

另一次被动观测在覆盖这 10 轮评测的 245 秒内采样 5,255 次，未观察到前台窗口、鼠标位置和剪贴板序号变化。采样可能漏掉短暂变化，结果只代表本次环境。[查看方法和原始数据](docs/evaluation.md)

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
