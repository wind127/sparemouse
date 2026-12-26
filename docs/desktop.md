# Give an agent an offline Linux desktop

Prepare a release checklist in Mousepad while you edit code. Ask your agent to fill a small table in Gnumeric. Open the same desktop, correct the text and download a copy before closing it. The optional desktop runs in a temporary Docker container on your machine.

![The operator reviews a bilingual release checklist inside a Linux desktop while the local editor stays open](assets/desktop.jpg)

## Build once

If you already have Docker with Linux containers and the Codex CLI, a local coding assistant can follow the [setup guide](../INSTALL.md#linux-desktop).

```text
Set up Codex Linux desktop via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

SpareMouse 0.4.1 uses the same desktop image as 0.3.0. It looks for `sparemouse-desktop:0.3.0`. This image includes a prebuilt blank workbook and gives applications more time to open on a cold desktop. If Docker reports that the image is missing, the adapter can use your existing local `sparemouse-desktop:0.2.0`. It never pulls an image at startup. For [team assignments](team.md) start the server with `mcp --desktop --worker --name Editor`.

The regular SpareMouse browser works without Docker. For this mode, use a local Docker Engine with Linux containers. The integration tests run on Ubuntu x64. Other hosts with local Docker sockets or Windows named pipes may work, but are not covered by those tests. A remote Docker daemon is unsupported.

From a new directory, obtain the matching build recipe and build the image. You need network access for this build.

```sh
git clone --depth 1 --branch v0.4.1 https://github.com/wind127/sparemouse.git
cd sparemouse
docker build -t sparemouse-desktop:0.3.0 ./desktop
```

Already using the matching source tree or an extracted portable ZIP? Run only the last command at its root. Inspect the Dockerfile and use your own trusted build. The CLI requires the local tag and never pulls an image at startup. The base image is pinned by digest. The build installs current packages from Debian's configured repositories, so builds can differ over time.

## Connect a client

With Node 22.13+ and Codex, register a separate desktop so you can keep a browser workspace too.

```sh
codex mcp add sparelinux -- npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1.tgz mcp --desktop --name Native
```

For another [stdio MCP client](mcp.md), use the same program and arguments following `--`. From a source checkout with `npm ci` complete, use `node /absolute/path/to/bin/sparemouse.js mcp --desktop --name Native`. For the [Windows portable package](windows.md), use the included Node executable and append `"--desktop", "--name", "Native"` after `"mcp"` in the argument list. Give the client time to launch the image. Leave out `--allow`. That flag is for the browser backend.

In a fresh session, try this request.

> In sparelinux, write a bilingual release checklist in Notes. Save it. Open the spreadsheet and enter Item and Count in A1 and B1, then Icons and 12 in A2 and B2. Enter one cell at a time with the arrow keys. Save and ask me to review both files. Keep the session open.

In your own terminal, find the named workspace. Keep its private URL out of chat.

```sh
npx -y https://github.com/wind127/sparemouse/releases/download/v0.4.1/sparemouse-0.4.1.tgz watch
```

Use `board` in place of `watch` for multiple previews. The operator and agent must use the same OS account and runtime directory. Each separate server process starts a new workspace.

## Review and keep a copy

1. Click **Take over** to stop new agent reads and actions. Select **Notes**, **Spreadsheet** or **Calculator** to focus an app. Click inside the live frame to edit. Use **Expand workspace** for a larger view.
2. In Notes or Spreadsheet, finish editing the current field. Click **Save in app** or press Ctrl+S while the remote input is focused. Wait for the save to finish. In Gnumeric, use Enter to commit a cell before saving.
3. Click **Notes.txt** or **Sheet.csv** to download the last saved version. Open the download to check it. Unsaved edits and files created under other names are excluded.
4. Choose **Hand back** and leave a short note. The agent must inspect again. Closing the viewer alone leaves the workspace running. Disconnecting the MCP client ends the temporary session and discards its files.

**Export limits.** Notes are UTF-8. Gnumeric exports the first saved sheet as cell values. Other sheets, formatting and formula source are lost. Some numbers and dates may change representation. CSV cells with formula-like prefixes receive a leading apostrophe, including negative numbers. The workbook, conversion and serialized row data each have a 1 MiB limit. Keep tables under 10,000 rows, 256 columns and 100,000 cells in total. Only the current manual operator can request these downloads. There is no general file transfer or host-folder mount.

## How the agent drives it

The same five [MCP tools](mcp.md#tool-contract) work with both backends. `browser_status` includes `"backend":"desktop"` in desktop mode. `browser_inspect` returns the active window title and three application references. Use `browser_picture` for controls inside the window, then `browser_step` with the latest revision.

| Action | Desktop behavior |
| --- | --- |
| `click` with `ref` | Launch or focus `e1` for Mousepad, `e2` for Gnumeric or `e3` for Galculator. |
| `move` and `point` | Move or click within the 960 × 640 virtual display. |
| `type` | Paste via the container's X11 clipboard. In Gnumeric, enter a single cell at a time to avoid the import dialog. |
| `press` | Send a supported key. Use `ControlOrMeta+S` to save and `Alt+Tab` to switch apps. |
| `scroll` | Scroll the view. Browser-specific `goto` and `fill` are unavailable. |

The container starts unprivileged with a private X display, temporary storage, a read-only root filesystem, no external network, and no host display, clipboard or directory mounts. The viewer and MCP client run on the host. The client can still send tool results or pictures to its model. See [trust boundaries](../SECURITY.md) and the [tests](evaluation.md#linux-desktop).

## Troubleshooting

- **Missing image** — Check `docker image inspect sparemouse-desktop:0.3.0` in the same local environment as your client. A different Docker context may have a different image store.
- **Could not start** — Check that `docker info` can contact a local Linux container engine and that your MCP client can find the Docker CLI. Windows Docker installations need Linux container mode.
- **Empty or old export** — Open the matching application, check its filename, save again and wait for the change marker to disappear. A file saved under a new name cannot be exported here.
- **No desktop after a restart** — A new connection creates an empty session. Download reviewed work before closing the client.
