# Working on SpareMouse

A useful first contribution is a failing test for an interruption, a stale action or a site that cannot be checked with the current tools. Use a tiny local page and an expected result. Keep credentials and viewer links out of issues.

## Develop

For a clean checkout of the current release, give a local coding assistant this line or use the [source instructions](INSTALL.md#source).

```text
Run the demo from source via https://github.com/wind127/sparemouse/blob/main/INSTALL.md
```

From an existing checkout, run these commands. `npm start` prints a private viewer link. Use `node bin/sparemouse.js --open` to open a window instead. That needs Edge, Chrome or full Chromium. `browser:install` installs only the headless shell for running tasks and tests.

```sh
npm ci
npm run browser:install
npm run doctor
npm start
```

Node 22.13 or later is required. SpareMouse tries the matching Playwright headless shell, Microsoft Edge and Google Chrome in that order. Skip the install command if you have a compatible system browser. You can point `SPAREMOUSE_EXECUTABLE_PATH` at a specific Chromium binary. Linux systems need the [Playwright browser dependencies](https://playwright.dev/docs/browsers#install-system-dependencies). If sandbox launch is blocked, use a browser and operating system configuration that supports it.

## Where to look

| Location | Responsibility |
| --- | --- |
| [bin/sparemouse.js](bin/sparemouse.js) | Commands, startup and shutdown |
| [src/browser.js](src/browser.js) and [policy](src/browser-policy.js) | Browser-local input, page observation, live frames and network scope |
| [src/session.js](src/session.js) | One in-flight action, ownership, cancellation and observation revisions |
| [src/desk.js](src/desk.js) and [server](src/server.js) | Browser lifetime and the authenticated local viewer |
| [src/mcp.js](src/mcp.js) | Official SDK stdio server and tool schemas |
| [src/discovery.js](src/discovery.js) | Operator-only links and multi-session previews |
| [src/team.js](src/team.js), [worker discovery](src/team-workers.js) and [inbox](src/worker.js) | Queue limits, assignments, expiry and handoff |
| [src/proxy.js](src/proxy.js) | Optional loopback CONNECT filter |
| [src/desktop.js](src/desktop.js) and [desktop](desktop) | Optional local Docker lifecycle, X11 worker, native input and saved-file export |
| [src/windows.js](src/windows.js) and [Windows guide](docs/windows-native.md) | Optional Windows driver process, window approval, background actions and native checks |
| [web](web) | Scratchpad, viewer, task controls and board |
| [demo](demo) and [src/sheet.js](src/sheet.js) | Offline example and link-sheet recipe |

## Run checks

```sh
npm test
npm run eval -- --runs 1 --pace 0.15
npm run eval -- --runs 10 --json trials.json
npm run eval:team -- --runs 3
npm pack --dry-run
```

The tests use disposable headless browsers, in-memory fixtures and loopback servers. The evaluation includes a deliberate failure to verify its focus detector. Compare the two sides of every run and report any failures, platform limitations or omitted checks. [Evaluation guide](docs/evaluation.md)

To exercise the optional desktop, use a Linux host with a local Docker daemon, a browser and the project dependencies. Run the tests without other SpareMouse containers starting in parallel, so the cleanup check can identify its own session.

```sh
docker build -t sparemouse-desktop:0.3.0 ./desktop
npm run test:desktop
```

The desktop tests open real native apps. They save public fixture screenshots under `.work`. The Linux job uploads only the named test captures. The standard `npm test` suite checks the adapter without requiring Docker.

For the queue recording, run `node scripts/capture-team.js` and `node scripts/capture-team.js zh-CN`. Use the same FFmpeg setup as the single-workspace recording.

Use `node scripts/capture.js` to record the actual demo with automated typing. It needs FFmpeg on PATH or a path in `FFMPEG`. Captures are saved to a fresh subdirectory of `.work`. Review both the first frame and the final table before updating the README.

The [Windows release builder](docs/windows.md#build-from-source) creates a separate portable ZIP. Keep the exact source, dependency lockfile, included licenses, release hashes and versioned download URLs aligned.

## Optional npm publishing

GitHub Releases host the downloads. The [npm workflow](https://github.com/wind127/sparemouse/actions/workflows/publish-npm.yml)
skips automatic publication unless the Actions repository variable `NPM_PUBLISH_ENABLED`
is set to `true`. A manual run always attempts a real public publish.

Before enabling it, authorize [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
for `wind127/sparemouse` and `publish-npm.yml` with direct publishing allowed.
For an initial publish without a trusted publisher, the workflow also accepts an
authorized granular npm token through the `NPM_TOKEN` Actions secret.

## Pull requests

Explain the affected user task, the observed behavior before and after, and the checks you ran. For UI changes include a capture using the demo data. For changes to handoff or network policy include a negative test. Do not include tokens or real browsing data.
