// Run separately on Linux with the SpareMouse desktop image already built:
// node --test test/desktop.integration.js
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));
const output = fileURLToPath(new URL('../.work/', import.meta.url));
const owner = 'desktop-operator-01';
const notes = /Notes\.txt.*Mousepad/i;

async function until(description, read, ready, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await read();
    if (ready(result)) return result;
    await delay(150);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}

// Read dimensions from the JPEG start-of-frame segment without an image library.
function jpegSize(bytes) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'JPEG start marker');
  assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9, 'JPEG end marker');
  for (let offset = 2; offset + 9 < bytes.length;) {
    const marker = bytes.readUInt16BE(offset);
    if ([0xffc0, 0xffc1, 0xffc2].includes(marker)) {
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    const size = bytes.readUInt16BE(offset + 2);
    if (size < 2 || marker === 0xffda) break;
    offset += 2 + size;
  }
  assert.fail('No JPEG frame header');
}

test('Linux desktop shares a saved bilingual note across MCP and operator control', {
  timeout: 180_000, skip: process.platform !== 'linux' && 'Requires a Linux Docker runner',
}, async t => {
  await mkdir(output, { recursive: true });
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-desktop-'));
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--desktop', '--name', 'Native'], env, stderr: 'pipe',
  });
  const client = new Client({ name: 'desktop-integration', version: '1.0.0' });
  let stderr = '', viewer, state, lastFrame;
  transport.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    await client.close();
    assert.deepEqual(await readdir(dir), [], 'The private discovery file should disappear on EOF');
    await rmdir(dir);
  });

  async function tool(name, args = {}, denied = false) {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000, signal: t.signal });
    assert.ok(!JSON.stringify(result).includes(viewer.hash.slice(1)), 'A tool exposed the viewer secret');
    const part = result.content[0];
    assert.equal(Boolean(result.isError), denied, name + (result.isError ? ' ' + part.text : ''));
    if (denied) return;
    return part.type === 'image' ? part : JSON.parse(part.text);
  }

  async function step(snapshot, action) {
    const result = await tool('browser_step', { revision: snapshot.revision, action });
    assert.ok(result.applied && result.snapshot, 'No fresh snapshot after ' + action.type);
    assert.notEqual(result.snapshot.revision, snapshot.revision);
    return result.snapshot;
  }

  async function picture({ revision }) {
    const image = await tool('browser_picture', { revision });
    assert.equal(image.mimeType, 'image/jpeg');
    lastFrame = Buffer.from(image.data, 'base64');
    assert.deepEqual(jpegSize(lastFrame), [960, 640]);
    return lastFrame;
  }

  async function request(path, body, status = 200, clientId = owner) {
    const response = await fetch(viewer.origin + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: 'Bearer ' + viewer.hash.slice(1), 'X-Viewer': clientId, 'Content-Type': 'application/json',
      },
      body: body && JSON.stringify({ id: state.id, epoch: state.epoch, ...body }),
    });
    const result = await response.json();
    assert.equal(response.status, status, body?.command ?? path);
    if (status !== 200) assert.ok(!Object.hasOwn(result, 'text'), 'Unauthorized notes read');
    if (result.state && clientId === owner) state = result.state;
    return result;
  }

  const inspect = () => tool('browser_inspect');
  const readNotes = async () => (await request('/command', { command: 'notes' })).text;
  const input = action => request('/command', { command: 'input', action });

  try {
    await client.connect(transport, { timeout: 90_000, signal: t.signal });
    const { stdout } = await promisify(execFile)(process.execPath, [cli, 'watch'], { env, timeout: 10_000 });
    const match = stdout.match(/\[Native\]\s+(http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64})/);
    assert.ok(match, 'watch should find the named desktop');
    viewer = new URL(match[1]);
    state = await request('/state');
    assert.equal(state.mode, 'running');
    await request('/command', { command: 'notes' }, 400);

    let snapshot = await until('Mousepad', inspect, s => notes.test(s.title));
    assert.equal(snapshot.url, 'desktop://linux/');
    for (const ref of ['e1', 'e2', 'e3']) assert.match(snapshot.tree, new RegExp('\\b' + ref + '\\b'));
    assert.match(snapshot.tree, /Notes/i);
    assert.match(snapshot.tree, /Gnumeric/i);
    assert.match(snapshot.tree, /calculator/i);
    await picture(snapshot);
    for (const action of [
      { type: 'goto', url: 'https://demo.test/' },
      { type: 'fill', ref: 'e1', text: 'Unavailable on a desktop' },
    ]) {
      await tool('browser_step', { revision: snapshot.revision, action }, true);
      snapshot = await inspect();
    }

    const draft = 'Release checklist / 发布清单\n\nDesign review / 设计评审';
    const edited = draft + '\nOperator approved / 人工确认';
    for (const action of [
      { type: 'move', x: 320, y: 220 }, { type: 'point', x: 320, y: 220 },
      { type: 'type', text: draft }, { type: 'press', key: 'ControlOrMeta+S' },
    ]) snapshot = await step(snapshot, action);
    await picture(snapshot);

    const { revision } = snapshot;
    await tool('browser_request_help', { revision, reason: 'Review the release checklist' });
    state = await request('/state');
    assert.equal(state.mode, 'paused');
    await request('/command', { command: 'notes' }, 400);
    await request('/command', { command: 'control', target: 'human' });
    assert.equal(state.writer, true);
    await request('/command', { command: 'notes' }, 400, 'desktop-operator-02');
    await tool('browser_inspect', {}, true);
    await tool('browser_picture', { revision }, true);
    await until('the saved agent draft', readNotes, text => text === draft, 5000);

    await input({ type: 'press', key: 'ControlOrMeta+A' });
    await input({ type: 'type', text: edited });
    assert.equal(await readNotes(), draft, 'Unsaved changes should not alter Notes.txt');
    await input({ type: 'press', key: 'ControlOrMeta+S' });
    await until('the saved operator edit', readNotes, text => text === edited, 5000);
    await request('/command', { command: 'control', target: 'running', note: 'Checklist approved' });
    await request('/command', { command: 'notes' }, 400);
    await tool('browser_step', { revision, action: { type: 'type', text: 'stale' } }, true);
    snapshot = await inspect();
    assert.notEqual(snapshot.revision, revision);
    assert.equal(snapshot.note, 'Checklist approved');
    assert.match(snapshot.title, notes);
    const saved = await picture(snapshot);
    await writeFile(join(output, 'notes.jpg'), saved);

    await step(snapshot, { type: 'click', ref: 'e2' });
    snapshot = await until('Gnumeric', inspect, s => /Gnumeric|Book1/i.test(s.title));
    const sheet = await picture(snapshot);
    await writeFile(join(output, 'sheet.jpg'), sheet);
    assert.ok(!sheet.equals(saved), 'Gnumeric should show a different desktop frame');
    await step(snapshot, { type: 'click', ref: 'e1' });
    await until('the return to Notes.txt', inspect, s => notes.test(s.title));
    assert.ok(!stderr.includes(viewer.hash.slice(1)), 'The CLI logged a viewer secret');
  } catch (error) {
    // The preview may already be private during a handoff. Keep the last
    // agent-visible frame instead of changing ownership just to take a picture.
    if (viewer) {
      const preview = await request('/preview').catch(() => null);
      if (preview?.image) lastFrame = Buffer.from(preview.image, 'base64');
    }
    if (lastFrame) await writeFile(join(output, 'desktop-failure.jpg'), lastFrame);
    if (stderr) t.diagnostic(stderr.replace(/[a-f0-9]{64}/gi, '[redacted]').slice(-1000));
    throw error;
  }
});
