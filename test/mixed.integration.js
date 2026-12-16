// Run separately on Linux after installing Chromium and building the desktop
// image. Both agents work on local fixtures. No public site is contacted.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { viewer } from '../scripts/viewer.js';
import { startDesk } from '../src/server.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));

async function until(description, check) {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for ' + description);
    await delay(150);
  }
}

// Query the same local Docker context as the SDK subprocess. Only inventory
// SpareMouse containers, including stopped ones. Never delete any containers.
async function desktopInventory() {
  const docker = async args => (await promisify(execFile)('docker', args, {
    env: getDefaultEnvironment(), timeout: 5000,
  })).stdout.trim();
  const host = await docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  assert.ok(host.startsWith('unix:///'), 'A local Docker socket is required');
  return async () => {
    const ids = await docker(['--host', host, 'container', 'ls', '-aq', '--no-trunc', '--filter', 'label=io.sparemouse.session']);
    return ids.split(/\s+/).filter(Boolean);
  };
}

function workspace(name, env, ...options) {
  const client = new Client({ name: 'mixed-' + name, version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--name', name, ...options], env, stderr: 'pipe',
  });
  transport.stderr.resume();
  async function call(tool, args = {}, denied = false) {
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 30_000 });
    assert.ok(!/#[0-9a-f]{64}/i.test(JSON.stringify(result)), 'A tool exposed a viewer link');
    assert.equal(Boolean(result.isError), denied, name + ' ' + tool);
    if (!denied) return JSON.parse(result.content[0].text);
  }
  async function step(snapshot, action) {
    const result = await call('browser_step', { revision: snapshot.revision, action });
    assert.ok(result.applied && result.snapshot, name + ' failed ' + action.type);
    return result.snapshot;
  }
  return {
    client, call, step, inspect: () => call('browser_inspect'),
    connect: () => client.connect(transport, { timeout: 90_000 }),
  };
}

function ref(snapshot, label) {
  const line = snapshot.tree.split('\n').find(line => line.includes('"' + label + '"'));
  const value = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1];
  assert.ok(value, 'Expected a visible ' + label + ' control');
  return value;
}

function privateLink(link) {
  assert.ok(/^http:\/\/127\.0\.0\.1:\d{1,5}\/#[0-9a-f]{64}$/.test(link), 'Expected a private local link');
  return new URL(link);
}

function exited(pid) {
  try {
    process.kill(pid, 0); // Test liveness without sending a signal.
    return false;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return true;
  }
}

async function request(url, path, body) {
  const response = await fetch(url.origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: 'Bearer ' + url.hash.slice(1), 'X-Viewer': 'mixed-operator', 'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, 200, body?.command ?? path);
  return response.json();
}

async function operator(url, body) {
  const { id, epoch } = await request(url, '/state');
  return request(url, '/command', { id, epoch, ...body });
}

test('a Chromium and a native desktop keep independent input, control and lifetimes', {
  timeout: 180_000, skip: process.platform !== 'linux' && 'Requires a Linux Docker runner',
}, async t => {
  const containers = await desktopInventory();
  const before = new Set(await containers());
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-mixed-'));
  const original = process.env.SPAREMOUSE_RUNTIME_DIR;
  process.env.SPAREMOUSE_RUNTIME_DIR = dir;
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  for (const key of ['SPAREMOUSE_EXECUTABLE_PATH', 'SPAREMOUSE_NO_SANDBOX', 'PLAYWRIGHT_BROWSERS_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const web = workspace('Web', env);
  const native = workspace('Native', env, '--desktop');
  let board, browser;
  t.after(async () => {
    if (original === undefined) delete process.env.SPAREMOUSE_RUNTIME_DIR;
    else process.env.SPAREMOUSE_RUNTIME_DIR = original;
    await Promise.all([web.client.close(), native.client.close(), browser?.close(), board?.close()]);
    assert.deepEqual(await readdir(dir), [], 'No private discovery records should remain');
    await rmdir(dir);
  });

  board = await startDesk({ kind: 'board' });
  const address = privateLink(board.url);
  browser = await viewer();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15_000);
  // Keep the private link out of navigation errors and assertion diagnostics.
  await page.addInitScript(key => sessionStorage.setItem('sparemouse', key), address.hash.slice(1));
  await page.goto(address.origin);
  await page.locator('#empty-board').waitFor();

  async function boardState(Web, Native) {
    const expected = { Web, Native };
    await page.waitForFunction(modes => {
      const cards = [...document.querySelectorAll('#sessions .workspace')];
      if (cards.length !== Object.values(modes).filter(Boolean).length) return false;
      return cards.every(card => {
        const mode = modes[card.querySelector('.workspace-name').textContent];
        const img = card.querySelector('.preview');
        return mode === card.dataset.mode && (mode === 'human'
          ? img.hidden && !img.hasAttribute('src')
          : !img.hidden && img.naturalWidth === 960 && img.naturalHeight === 640);
      });
    }, expected);
    const { sessions } = await request(address, '/sessions');
    assert.equal(sessions.length, Object.values(expected).filter(Boolean).length);
    for (const row of sessions) {
      assert.equal(row.mode, expected[row.name]);
      assert.equal(row.site, row.mode === 'human' ? '' : row.name === 'Native' ? 'linux' : 'demo.test');
      assert.equal(row.image.length === 0, row.mode === 'human');
    }
    return sessions;
  }

  await Promise.all([web.connect(), native.connect()]);
  const created = (await containers()).filter(id => !before.has(id));
  assert.equal(created.length, 1, 'Expected exactly one new SpareMouse desktop container');
  const rows = await boardState('running', 'running');
  const browserRow = rows.find(row => row.name === 'Web');
  const desktopRow = rows.find(row => row.name === 'Native');
  assert.ok(browserRow && desktopRow && browserRow.image !== desktopRow.image);
  assert.notEqual(browserRow.id, desktopRow.id);
  assert.notEqual(browserRow.pid, desktopRow.pid);
  const webURL = privateLink(browserRow.link);
  const nativeURL = privateLink(desktopRow.link);
  assert.ok(webURL.origin !== nativeURL.origin && webURL.hash !== nativeURL.hash);

  let [catalog, note] = await Promise.all([web.inspect(), native.inspect()]);
  assert.equal(catalog.url, 'https://demo.test/');
  assert.equal(note.url, 'desktop://linux/');
  assert.match(note.title, /Notes\.txt.*Mousepad/i);
  [catalog, note] = await Promise.all([
    web.step(catalog, { type: 'click', ref: ref(catalog, 'Add Swatch') }),
    native.step(note, { type: 'point', x: 320, y: 220 }),
  ]);

  // Web changes owner twice. The desktop revision must remain usable throughout.
  const nativeText = 'Desktop release notes';
  await operator(webURL, { command: 'control', target: 'paused' });
  await boardState('paused', 'running');
  await web.call('browser_inspect', {}, true);
  note = await native.step(note, { type: 'type', text: nativeText });
  await operator(webURL, { command: 'control', target: 'human' });
  await boardState('human', 'running');
  await web.call('browser_inspect', {}, true);
  note = await native.step(note, { type: 'press', key: 'ControlOrMeta+S' });
  await operator(webURL, { command: 'control', target: 'running', note: 'Web approved' });

  // Reverse the roles. Read the actual file while the browser writes a different value.
  catalog = await web.inspect();
  assert.equal(catalog.note, 'Web approved');
  await native.call('browser_request_help', { revision: note.revision, reason: 'Verify the saved note' });
  await boardState('running', 'paused');
  await operator(nativeURL, { command: 'control', target: 'human' });
  await boardState('running', 'human');
  await native.call('browser_inspect', {}, true);
  const edit = (snapshot, text) => web.step(snapshot, {
    type: 'fill', ref: ref(snapshot, 'Use case for Swatch'), text,
  });
  const [checked, file] = await Promise.all([
    edit(catalog, 'Browser palette review'), operator(nativeURL, { command: 'notes' }),
  ]);
  assert.equal(file.text, nativeText);
  assert.match(checked.tree, /Browser palette review/);
  assert.ok(!checked.tree.includes(nativeText));
  await operator(nativeURL, { command: 'control', target: 'running', note: 'Desktop approved' });
  assert.equal((await native.inspect()).note, 'Desktop approved');
  await boardState('running', 'running');

  await native.client.close();
  await boardState('running', null);
  await until('the desktop process to exit', () => exited(desktopRow.pid));
  await until('the desktop container to be removed', async () => !(await containers()).includes(created[0]));
  assert.equal((await readdir(dir)).length, 1);
  const final = await edit(checked, 'Browser finished');
  assert.equal(final.note, 'Web approved');
  assert.match(final.tree, /Browser finished/);
  await web.client.close();
  await boardState(null, null);
  await until('the browser process to exit', () => exited(browserRow.pid));
  await page.locator('#empty-board').waitFor();
});
