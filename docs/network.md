# Using a trusted local proxy for HTTPS

Some networks require an HTTP proxy to reach HTTPS sites. If the built-in demo works but a real page times out, first check the address, connectivity and the exact [allowed origins](mcp.md#choose-the-browsers-scope). If you already run a trusted HTTP proxy on this computer, you can opt in for one SpareMouse process.

## Try one public page

Replace `8080` with your proxy's listening port. Use only an HTTP proxy that accepts CONNECT without credentials. SpareMouse accepts `http://127.0.0.1:PORT` with a decimal port from 1 to 65535. An optional trailing slash is fine. Hostnames, other IP addresses, usernames, passwords, paths, query strings and fragments are rejected.

From a source checkout with dependencies installed, run this in a POSIX shell.

```sh
SPAREMOUSE_HTTPS_PROXY=http://127.0.0.1:8080 node bin/sparemouse.js collect https://example.org/
```

For the [Windows portable package](windows.md), open a fresh PowerShell window in the extracted folder.

```powershell
$env:SPAREMOUSE_HTTPS_PROXY = 'http://127.0.0.1:8080'
.\runtime\node.exe .\bin\sparemouse.js collect https://example.org/
```

Look for *Example Domain* and an `OK` status in the CSV. Close that PowerShell window when finished. To use **Link sheet**, omit `collect` and its URL and open the private viewer link yourself.

For [MCP](mcp.md), put the variable in the environment of the **server process** and restart it. Keep the same `--allow` flags. Each required origin needs its own entry, including redirects to another host or port. Setting the variable on `watch` or `board` cannot change an existing browser. Leave it unset to return to direct access.

## A Windows example

On 16 December 2026 we ran two small comparisons on one Windows machine with Microsoft Edge and an existing trusted local proxy. Each trial used a fresh browser. The same 15-second navigation timeout applied to both routes. A pass required loading the public [TodoMVC sample](https://demo.playwright.dev/todomvc/), entering two Chinese items and reading both back. The sample keeps its list in the browser.

| Check | Direct | Local proxy | Successful proxy navigation times |
| --- | ---: | ---: | --- |
| [Early check through MCP stdio](results/edge-mcp-0.3.0.json) | 0/3 | 3/3 | 1.32, 1.40, 1.52 s |
| [Repeat with the browser adapter](results/edge-0.3.0.json) | 1/3 | 3/3 | 2.55, 1.45, 1.46 s |

The one successful direct navigation took 7.79 s. All other direct attempts timed out. Timings include inspection after navigation and exclude browser startup. This page and network were variable. These runs do not establish how a proxy will perform on another connection.

To reproduce the second check, use the [optional comparison script](../scripts/evaluate-network.js) in a source checkout with dependencies installed. Set `SPAREMOUSE_HTTPS_PROXY` as above. Point `SPAREMOUSE_EXECUTABLE_PATH` at Edge if you want to select that browser explicitly.

```sh
node scripts/evaluate-network.js --runs 3 --json network.json
```

This command makes public network requests, alternates the order of the two routes and exits nonzero if a proxied run fails. Direct failures are recorded as controls. It is excluded from the offline test suite.

## What the setting changes

- By default, allowed sites connect directly. The browser does not select a proxy from your system settings or from `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`.
- With this option, only explicitly allowed **HTTPS** origins use the proxy. Allowed **HTTP** origins still connect directly, including local development servers. If you require all traffic to use a proxy, leave HTTP origins out.
- The offline demo, HTTP-only sessions and the optional Linux desktop do not use this setting. The browser keeps its usual restrictions on popups, WebSockets and service workers.
- Each proxied browser gets a temporary listener on IPv4 loopback and its own random password. The listener accepts only authenticated CONNECT requests for listed HTTPS host and port pairs. It sends the destination to the configured proxy without passing along the browser's proxy credentials. Closing the browser closes its listener and tunnels.
- Chromium verifies the destination certificate. SpareMouse passes through encrypted traffic. The proxy can see the destination host and port, and a proxy with a certificate authority trusted by the browser may inspect the contents. Trust the proxy, its DNS resolution and the allowed sites. Avoid sharing environment dumps and protocol traces.

This is a browser request policy. It does not isolate your host network, stop scripts on an allowed site, or restrict access to particular paths within an origin. Read the [trust boundaries](../SECURITY.md) before testing real data.

## If navigation fails

The filter waits up to 10 seconds for the upstream tunnel. A browser navigation waits up to 15 seconds for the document to load through `DOMContentLoaded`. A blocked redirect or an unreachable local proxy may produce `ERR_TUNNEL_CONNECTION_FAILED`. Check the port, CONNECT support and the redirect destination. Missing resource origins can leave a page incomplete even when its main document loads.

SpareMouse does not retry a failed navigation or fall back to a direct HTTPS connection. Inspect the current page before trying again, especially after any action that might have submitted data.
