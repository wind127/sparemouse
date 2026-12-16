import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));

test('MCP CLI and a private viewer edit the same local form across a handoff', { timeout: 60_000 }, async t => {
  const fixture = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<title>Draft</title><input aria-label="Note" style="position:fixed;left:10px;top:10px;width:240px;height:40px">');
  }).listen(0, '127.0.0.1');
  t.after(() => {
    fixture.close();
    fixture.closeAllConnections();
  });
  await once(fixture, 'listening');
  const origin = 'http://127.0.0.1:' + fixture.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-mcp-'));
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  for (const key of ['SPAREMOUSE_EXECUTABLE_PATH', 'SPAREMOUSE_NO_SANDBOX', 'PLAYWRIGHT_BROWSERS_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--allow', origin], env, stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk; });
  const client = new Client({ name: 'sparemouse-integration', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    assert.deepEqual(await readdir(dir), [], 'The server should remove its discovery record on EOF');
    await rmdir(dir);
  });
  await client.connect(transport);
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'watch'], { env, windowsHide: true });
  const link = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#([a-f0-9]{64})/);
  assert.ok(link, 'watch should find this process in its own runtime directory');
  const viewer = new URL(link[0]).origin;
  const token = link[1];
  const headers = { Authorization: 'Bearer ' + token, 'X-Viewer': 'test-viewer-001', 'Content-Type': 'application/json' };
  assert.equal((await fetch(viewer + '/state')).status, 401);
  let state = await (await fetch(viewer + '/state', { headers })).json();
  assert.equal(state.mode, 'running');

  async function command(body) {
    const response = await fetch(viewer + '/command', {
      method: 'POST', headers, body: JSON.stringify({ id: state.id, epoch: state.epoch, ...body }),
    });
    assert.equal(response.status, 200);
    state = (await response.json()).state;
  }
  async function call(name, args = {}, expectedError = false) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!JSON.stringify(result).includes(token), 'The viewer token must stay out of tool results');
    assert.equal(Boolean(result.isError), expectedError, name);
    if (expectedError) return;
    const part = result.content[0];
    return part.type === 'image' ? part : JSON.parse(part.text);
  }

  const first = await call('browser_inspect');
  await call('browser_step', { revision: first.revision, action: { type: 'goto', url: viewer } }, true);
  const open = await call('browser_step', { revision: first.revision, action: { type: 'goto', url: origin } });
  const ref = open.snapshot.tree.match(/textbox "Note".*?ref=(e\d+)/)?.[1];
  assert.ok(ref);
  const fill = { type: 'fill', ref, text: 'Agent draft' };
  const { snapshot } = await call('browser_step', { revision: open.snapshot.revision, action: fill });
  assert.match(snapshot.tree, /Agent draft/);
  const { revision } = snapshot;
  const picture = await call('browser_picture', { revision });
  assert.equal(picture.mimeType, 'image/jpeg');
  assert.equal(Buffer.from(picture.data, 'base64').readUInt16BE(0), 0xffd8);

  await call('browser_request_help', { revision, reason: 'Review draft' });
  assert.equal((await call('browser_status')).mode, 'paused');
  state = await (await fetch(viewer + '/state', { headers })).json();
  assert.equal(state.reason, 'Review draft');
  await command({ command: 'control', target: 'human' });
  assert.equal(state.writer, true);
  const otherViewer = await fetch(viewer + '/command', {
    method: 'POST', headers: { ...headers, 'X-Viewer': 'test-viewer-002' },
    body: JSON.stringify({ id: state.id, epoch: state.epoch, command: 'control', target: 'running' }),
  });
  assert.equal(otherViewer.status, 400, 'A different viewer cannot return control for this one');
  await call('browser_inspect', {}, true);
  await call('browser_picture', { revision }, true);
  await call('browser_step', { revision, action: fill }, true);
  await command({ command: 'input', action: { type: 'point', x: 40, y: 25 } });
  await command({ command: 'input', action: { type: 'press', key: 'ControlOrMeta+A' } });
  await command({ command: 'input', action: { type: 'type', text: 'Viewer correction' } });
  await command({ command: 'control', target: 'running', note: 'Please check the correction' });
  await call('browser_step', { revision, action: fill }, true);
  const fresh = await call('browser_inspect');
  assert.match(fresh.tree, /Viewer correction/);
  assert.equal(fresh.note, 'Please check the correction');
  assert.notEqual(fresh.revision, revision);
  const resumed = await call('browser_step', { revision: fresh.revision, action: { type: 'press', key: 'End' } });
  assert.equal(resumed.applied, true);
  assert.match(resumed.snapshot.tree, /Viewer correction/);
  assert.ok(!stderr.includes(token), 'The MCP process must keep the private link out of its logs');
});
