# SpareMouse on Windows

This page covers the portable browser demo and team queue. To share an existing app window, use [Windows Direct from the current source checkout](windows-native.md).

For Windows 11 x64 with Edge, Chrome or full Playwright Chromium. The [0.4.1 portable ZIP](https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1-windows-x64.zip) includes Node.js. You can run it without installing npm, changing PATH or using an administrator account.

To have a local coding assistant handle [setup](../INSTALL.md), paste this line.

```text
Install and open the demo via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

## Open your workspace

1. In File Explorer, right-click the ZIP and choose **Extract All**. Use a short local path such as `C:\Tools` and keep the extracted files together.
2. Open the **SpareMouse** folder. Double-click **Start SpareMouse.cmd** for one browser or **Start Team.cmd** for the [parallel queue](team.md).
3. A temporary browser window opens. Keep the terminal running. Select **Start demo** and type a line in the left editor while the right browser fills in the table.
4. Save your CSV, then close the main window to stop SpareMouse. You can also press **Ctrl+C** in the terminal.

The offline demo needs no model key or network access. For real sites, the task browser still uses your computer's network. Only allow sites you trust.

**Prefer your own browser?** From the extracted folder run `.\runtime\node.exe .\bin\sparemouse.js demo` or replace `demo` with `team`. Open the private link on this computer and stop the process with **Ctrl+C**. Anyone who has the link can control that session, so keep it private.

If you choose **Start Team.cmd**, select **Try parallel demo**. Each browser fills its own shortlist. Check the combined five rows and download the CSV. **Hold queue** pauses new starts. Open an active workspace to take over. Save results before closing the terminal. See [network settings](network.md) for HTTPS timeouts on connections that require a proxy.

## Check the installation

Open PowerShell in the extracted **SpareMouse** folder and run

~~~powershell
.\runtime\node.exe .\bin\sparemouse.js doctor
~~~

The check loads the offline demo and prints the browser name. If it cannot find a browser, install Edge or Chrome, or set `SPAREMOUSE_EXECUTABLE_PATH` for the current terminal to point at a compatible Chromium executable. For example, if Chrome is installed in another folder, replace the sample path below.

~~~powershell
$env:SPAREMOUSE_EXECUTABLE_PATH = 'D:\Apps\Chrome\Application\chrome.exe'
.\runtime\node.exe .\bin\sparemouse.js doctor
.\runtime\node.exe .\bin\sparemouse.js --open
~~~

## Use the CLI or connect an agent

~~~powershell
.\runtime\node.exe .\bin\sparemouse.js --help
.\runtime\node.exe .\bin\sparemouse.js collect https://example.org
.\runtime\node.exe .\bin\sparemouse.js watch
.\runtime\node.exe .\bin\sparemouse.js board
~~~

For an MCP client, use absolute paths to the bundled executable and script. Adjust both paths to match your extraction folder. This example starts the offline demo.

~~~json
{
  "mcpServers": {
    "sparemouse": {
      "command": "C:\\Tools\\SpareMouse\\runtime\\node.exe",
      "args": ["C:\\Tools\\SpareMouse\\bin\\sparemouse.js", "mcp"]
    }
  }
}
~~~

To grant access to a site, append `"--allow", "https://example.org"` to the arguments. Repeat the pair for each origin the page requires. Run the **watch** command from a separate terminal for your private viewer link. Take control before entering sensitive information. A page can still display sensitive content after you hand it back.

The **board** command prints a private link for monitoring multiple agents. Anyone with that link can reach every session listed there. Read `SECURITY.md` in the extracted folder before granting access to real sites.

The ZIP also includes an optional Linux desktop build recipe in `desktop`. That mode needs your own Docker installation with Linux containers. See `docs/desktop.md` for setup and the limits of the automated tests. The default browser and the launcher do not use Docker.

## Verify a download

Compare the SHA-256 value with the entry for your ZIP in [SHA256SUMS for 0.4.1](https://github.com/wind127/sparemouse/releases/download/v0.4.1/SHA256SUMS). Run this command in the folder containing your downloaded ZIP, adjusting the version if needed.

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\sparemouse-0.4.1-windows-x64.zip
~~~

## Build from source

Maintainers need Windows x64, the built-in curl and tar tools, and Node.js 22.13 or later. In the source checkout, run

~~~powershell
node .\scripts\portable.js
~~~

Each build creates a fresh directory under `.work/portable-*` and prints the ZIP path and checksum. The builder verifies the [official Node.js 24.24.0 LTS Windows x64 ZIP and executable](https://nodejs.org/en/blog/release/v24.24.0#shasums), runs npm pack, then installs production dependencies from the lockfile with lifecycle scripts disabled. It checks the extracted files and runs **doctor** before writing the checksum file. Keep the Node.js license in `runtime\LICENSE` and the notices bundled with dependencies when redistributing.
