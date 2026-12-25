# Install SpareMouse 0.4.0

For the optional **Windows native background** experiment, follow the [source guide](docs/windows-native.md). The v0.4.0 downloads predate this feature. [Windows 原生后台操作指南](docs/windows-native.md#中文指南)

[中文快速上手](docs/quickstart.zh-CN.md) · [Copy a setup prompt / 复制部署提示词](docs/prompts.md) · [Troubleshooting](docs/launch.md#troubleshooting)

**For a person.** On Windows 11 x64, extract the [ZIP](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-windows-x64.zip) and double-click **Start SpareMouse.cmd**. If you have Node.js 22.13+ and a desktop browser, this command works across Windows, macOS and Linux.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz --open
```

Click **Start demo**. Save your CSV before closing the main window. The demo uses local sample data and a script. No model, login or Docker is required.

## For a setup assistant

Run only the mode the user requested. Default to **demo**. Work as the current user. Keep existing files and settings intact. Do not change the system browser, disable the browser sandbox, expose ports or copy private viewer links into chat or logs.

### 1. Choose one install path

Use an existing verified 0.4.0 installation if available. Otherwise use a fresh, user-writable folder. For a source request use [Source](#source) instead.

- **Windows 11 x64**. Download the [portable ZIP](https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0-windows-x64.zip) and [SHA256SUMS](https://github.com/wind127/sparemouse/releases/download/v0.4.0/SHA256SUMS). Match the exact filename and SHA-256 before extracting. From the extracted `SpareMouse` folder run `.\runtime\node.exe .\bin\sparemouse.js doctor`. The ZIP includes Node.js.
- **macOS, Linux or another platform with Node.js 22.13+ and npm**. Install into a dedicated local folder, without a global npm install. In that folder run the two commands below. In PowerShell, use `npm.cmd` if script execution is restricted.

```sh
npm install --prefix . --no-audit --no-fund --ignore-scripts https://github.com/wind127/sparemouse/releases/download/v0.4.0/sparemouse-0.4.0.tgz
node ./node_modules/sparemouse/bin/sparemouse.js doctor
```

**Check** that `doctor` exits successfully and prints `Ready`. An interactive window also needs a desktop session and Edge, Chrome or [full Chromium](https://playwright.dev/docs/browsers). A headless shell can pass `doctor` but cannot display the viewer. If a browser is missing, or only a headless shell is present and `--open` fails on a graphical desktop, install the matching Chromium into the user's Playwright cache and retry once.

```sh
npx -y playwright-core@1.66.0 install chromium --no-remove
```

For the Windows ZIP use `.\runtime\node.exe .\node_modules\playwright-core\cli.js install chromium --no-remove` from its folder. If a system prerequisite is missing, report it. Use a system package manager or administrator privileges only with the user's permission.

### 2. Launch just the requested mode

Use the **same executable and script** that passed `doctor`. Replace `doctor` with the arguments below. Keep the process running independently of the assistant's command timeout. On Windows, start the bundled Node executable directly with the script path as a separate quoted argument. Use a hidden console for the helper and let SpareMouse show its own window.

| Requested mode | Arguments | Check in the opened window |
| --- | --- | --- |
| Demo / 双光标演示 | `--open` | **Start demo** and the editor are visible |
| Team / 团队队列 | `team --open` | **Try parallel demo** is available |
| Board / 工作区总览 | `board --open` | Existing local agents or an empty board appear |

Confirm `window opened.` before reporting success. Leave the window open for the user. Give the restart command or launcher, the install location, and how to stop. Closing the main window stops this viewer and its local tasks. Save downloads first. Independently launched MCP servers keep running.

**No graphical session?** Run the check, then give the user the exact restart command for their desktop. If they prefer a link, they can omit `--open` in their own terminal and open the private link there. Stop that process with Ctrl+C. Do not start a link-only service with the link hidden or claim a window opened when it did not.

### Codex

Only for an explicit Codex request. Follow [Codex MCP setup](https://developers.openai.com/codex/mcp/) using the **absolute** Node and script paths verified above. Skip the demo launch. Check the named registration first. Reuse an identical one. If it differs, leave it unchanged and use a free name.

```sh
codex mcp add sparemouse -- "<node-path>" "<script-path>" mcp --name Review
codex mcp get sparemouse
```

Replace both placeholders with actual paths. Register only the default offline site. Start `board --open` using the same Node and script. Tell the user to start a new Codex session and ask for `browser_status`. Distinguish registration from a verified client connection. For Claude Desktop or an explicit site, see [MCP](docs/mcp.md).

### Linux desktop

Only for an explicit offline desktop request. Require a running local Docker Engine with Linux containers. Build from the ZIP or the matching [source tag](https://github.com/wind127/sparemouse/tree/v0.4.0). The Node package alone has no Dockerfile. Reuse a trusted local image if present. From the directory containing `desktop/`, build the missing image and verify it.

```sh
docker build -t sparemouse-desktop:0.3.0 ./desktop
docker image inspect sparemouse-desktop:0.3.0
```

Use the Codex steps above with server name `sparelinux` and arguments `mcp --desktop --name Native`. The 0.4.0 app uses the 0.3.0 image. [Desktop guide](docs/desktop.md)

## Source

Use a fresh location or an existing checkout of this tag without overwriting edits. The command below assumes Node.js 22.13+, npm, Git and a compatible browser.

```sh
git clone --depth 1 --branch v0.4.0 https://github.com/wind127/sparemouse.git
cd sparemouse
npm ci --ignore-scripts
node bin/sparemouse.js doctor
node bin/sparemouse.js --open
```

If a browser is missing, use the full Chromium command above. [Development and testing](CONTRIBUTING.md)
