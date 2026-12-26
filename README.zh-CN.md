# <img src="web/mark.svg" width="38" alt=""> SpareMouse

**一台电脑，两个光标。你写代码，AI 同时测表单。**

SpareMouse 给每个 AI 一个独立浏览器。你在编辑器里继续打字，随时能从私有看板查看进度。发现有一项填错了？接管那一页，改完再交还。AI 必须重新读取你改过的页面，才能继续操作。其他工作区照常运行。

[0.4.0 版在同一台电脑上跑了 10 轮浏览器测试](docs/evaluation.md#browser-measurements)。编辑器收齐 **2,778 个模拟输入字符，失焦 0 次**，任务浏览器同时完成 30 行表格。每次交还后，测试都尝试执行一条接管前的旧指令，10 次全部被拦截。

**[Windows Direct](docs/windows-native.md#中文指南)**　只共享一个窗口，输入和截图分别授权。SpareMouse 直接调用 Cua Driver 在后台操作。点击效果不明时先回读核对，不自动补点。应用仍可能自行获取焦点。需从源码使用。

**[一句话部署](#一句话部署)**　·　[下载 Windows 版](https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1-windows-x64.zip)　·　[接入你的 AI](#接入你的-ai)　·　[English](README.md)　·　**简体中文**

![privacy](https://img.shields.io/badge/privacy-local--first-007f72?style=flat-square) ![stack](https://img.shields.io/badge/stack-Node.js%2022%2B%20%7C%20MCP-3265bc?style=flat-square) [![Windows ZIP 0.4.1](https://img.shields.io/badge/Windows%20ZIP-v0.4.1-2b7a4b?style=flat-square)](https://github.com/wind127/sparemouse/releases/tag/v0.4.1) [![license](https://img.shields.io/badge/license-MIT-536579?style=flat-square)](LICENSE) [![Linux desktop](https://github.com/wind127/sparemouse/actions/workflows/desktop.yml/badge.svg)](https://github.com/wind127/sparemouse/actions/workflows/desktop.yml)

[![绿色光标在左侧编辑器里写代码，橙色光标在独立浏览器里填表，最终导出三行 CSV。](docs/assets/hero.zh-CN.gif)](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-zh-CN.mp4)

*实机加速录屏。左边模拟打字，右边运行离线脚本。[看视频](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-zh-CN.mp4) · [看两个真实 Codex Agent 如何协作](#两个-agent-共享预算)*

## 一句话部署

把下面这句话复制给**能在本机执行命令**的 AI 助手。也可以先看[安装步骤](INSTALL.md)。

```text
按此指南安装并打开演示 https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

**自己装也很快。** Windows 11 x64 用户解压 [0.4.1 便携包](https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1-windows-x64.zip)，双击 **Start SpareMouse.cmd**，包里已带 Node。Windows、macOS 或 Linux 已有 Node.js 22.13 及以上版本时，也可以用下面的命令从 npm 运行 SpareMouse 0.4.2。

```sh
npx -y sparemouse@0.4.2 --open
```

电脑上需要有 Edge、Chrome 或完整版 Playwright Chromium。点 **开始演示**，在左侧打一行字。趁右侧填表时，点 **接管**，改一条备注，再点 **交还**。关闭主窗口前下载 CSV，核对三行数据和你的修改。**演示不用登录，不需要 API Key 或 Docker。**

[其他场景的部署提示词](docs/prompts.md) · [中文上手指南](docs/quickstart.zh-CN.md) · [启动故障排查](docs/launch.md#troubleshooting)

## 谁最适合用

| 你在做什么 | 容易遇到的麻烦 | SpareMouse 怎么帮你 |
| --- | --- | --- |
| 开发和测试网页 | AI 要点表单，你还在编辑器里打字 | [给 AI 独立浏览器](docs/mcp.md#choose-the-browsers-scope)测试本地应用，随时改一项，再交还 |
| 调研和比价 | 开了 20 个标签，复制标题费时，还容易漏掉坏链接 | [一次粘贴最多 20 个网址](docs/quickstart.zh-CN.md#并行整理网页)，按顺序导出 CSV，失败的网址也保留 |
| 让多个 Agent 分工 | 共用浏览器，容易串账号、覆盖彼此的输入 | [每个 Agent 一个工作区](docs/quickstart.zh-CN.md#给自己的-agent-指派任务)，只把选中的文字结果交给下一个任务 |
| 复核文档和表格 | 想在应用里改完草稿、核对金额再下载 | [打开离线 Linux 桌面](docs/desktop.md)，在 Gnumeric 里改数量，导出重算后的表格 |
| 复核 Windows 应用中的草稿 | 想先让 AI 读一遍，暂时不允许改动 | [只共享一个窗口](docs/windows-native.md#中文指南)，关闭输入和截图。要改权限时，重新连接并授权。实验功能，需从源码使用。 |

## 两个 Agent 共享预算

**每月 25 美元，能同时买到设计打样和代码片段管理工具吗？** 两个独立的 Codex 会话各自操作一个 Edge 浏览器。Scout 找设计工具，Editor 找开发工具。Scout 交出报价后，Editor 用这段文字算出余额，写回自己的表格。

| Scout 找到 Stacklet，每月 12 美元 | Editor 找到 Snippet，每月 10 美元 |
| --- | --- |
| ![Scout 只把 Stacklet 加入自己的清单，写下用途“制作设计样稿”。](docs/assets/budget-scout.jpg) | ![Editor 的清单里只有 Snippet，备注写着“合计 22，剩余 3”。](docs/assets/budget-editor.jpg) |

**合计 22 美元，还剩 3 美元。** 三次交付都与页面回读一致。这里用的是离线示例目录，没有实际下单。[查看这次实测的工具调用与回读结果](docs/team-evaluation.md#the-25-budget-test)

## 接入你的 AI

模型由你的 [MCP 客户端](docs/mcp.md)提供。**已安装 Codex CLI** 时，把这句话交给本地助手。它会为 Codex 注册一个只能访问离线示例的浏览器，并打开工作区总览。

```text
按此指南给 Codex 接入离线浏览器 https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

配置完成后，新开一个 Codex 会话，试着交给它这个任务。

> 用 SpareMouse 在 Code 分类里选两款工具，月费合计低于 20 美元。分别写上用途，填完先让我复核。

[![Agent 填好两行用途后暂停，发出复核请求，你可以直接接管同一张表。](docs/assets/handoff.png)](docs/mcp.md#watch-and-take-over)

<details>
<summary>手动接入 Codex 或使用 Claude Desktop</summary>

已有 Node.js 22.13 及以上版本时，运行下面的命令，给 Codex 注册一个只允许访问离线示例的浏览器。

```sh
codex mcp add sparemouse -- npx -y sparemouse@0.4.2 mcp --name Review
```

客户端启动服务后，在另一个终端打开工作区总览。

```sh
npx -y sparemouse@0.4.2 board --open
```

要测试自己的应用，在服务端命令后加上可信的精确来源，例如 `--allow http://localhost:3000`。一旦指定来源，离线示例就不再默认开放。[接入与权限说明](docs/mcp.md) · [Claude Desktop 配置](docs/mcp.md#claude-desktop)

</details>

## 两个浏览器，一张清单

双击 **Start Team.cmd**，或复制[团队队列部署提示词](docs/prompts.md#team)。点 **试试并行演示**，暂停一边，另一边照常工作。恢复后，两份结果会按价格合并，得到 **5 行清单，每月共 45 美元**。

[![两个浏览器并行筛选设计工具和开发工具，最后按价格合并。](docs/assets/team.zh-CN.gif)](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-team-zh-CN.mp4)

*内置脚本实机加速录屏。[看视频](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-team-zh-CN.mp4) · [设置同时运行 1 到 4 个任务](docs/team.md)*

## 打字真的不会中断吗？

[0.4.0 的浏览器测试](docs/evaluation.md#browser-measurements)在同一台 Windows 电脑上同时检查人的输入和 AI 的工作进度。以下结果限于独立浏览器，不能据此判断本机 Windows 应用是否会抢焦点。

| 测试场景 | 10 轮结果 |
| --- | --- |
| 在查看页的编辑器里模拟打字，另一个浏览器同时填表 | 编辑器收齐 **2,778 个字符，失焦 0 次**，任务浏览器完成并核对了全部 30 行 |
| 人工接管期间，Agent 尝试读取、截图或写入 | 30 次请求全部被拦截 |
| 交还后，Agent 尝试执行接管前的旧操作 | 10 次旧操作全部被拒绝 |

**使用边界**　每个浏览器使用临时配置，只支持单标签页，共用本机网络。暂停会阻止 Agent 继续操作，网页自身的脚本仍可运行。请在关闭主窗口前保存结果，私密控制链接不要外传。只有可选的 Linux 桌面需要 Docker。

[从源码运行](INSTALL.md#source) · [评测](docs/evaluation.md) · [安全说明](SECURITY.md) · [调研](docs/research.md) · [设计](docs/design.md) · [路线图](docs/roadmap.md) · [参与贡献](CONTRIBUTING.md) · [MIT 许可](LICENSE)
