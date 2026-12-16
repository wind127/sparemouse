import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connect, viewer } from '../scripts/viewer.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));

function workspace(name, env) {
  const client = new Client({ name: 'test-' + name, version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--name', name], env, stderr: 'pipe',
  });
  transport.stderr.resume();
  async function call(tool, args = {}) {
    const result = await client.callTool({ name: tool, arguments: args });
    assert.ok(!result.isError, name + ' failed ' + tool);
    return JSON.parse(result.content[0].text);
  }
  async function step(snapshot, label, text) {
    const line = snapshot.tree.split('\n').find(line => line.includes('"' + label + '"'));
    const ref = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1];
    assert.ok(ref, 'Missing ' + label + ' in ' + name);
    const action = text === undefined ? { type: 'click', ref } : { type: 'fill', ref, text };
    const result = await call('browser_step', { revision: snapshot.revision, action });
    assert.ok(result.applied && result.snapshot);
    return result.snapshot;
  }
  async function start() {
    await client.connect(transport);
    const first = await call('browser_inspect');
    assert.equal(first.url, 'https://demo.test/');
    return step(first, 'Add Swatch');
  }
  return { client, transport, call, step, start };
}

async function watch(env) {
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'watch'], { env, windowsHide: true });
  const active = new Map();
  for (const line of stdout.trim().split(/\r?\n/)) {
    const match = line.match(/^MCP process (\d+) \[(Design|QA)\]\s+(http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64})$/);
    assert.ok(match && !active.has(match[2]), 'Expected one private link per named process');
    active.set(match[2], { pid: Number(match[1]), url: new URL(match[3]) });
  }
  return active;
}

async function state(url, credentials = url) {
  const response = await fetch(url.origin + '/state', {
    headers: { Authorization: 'Bearer ' + credentials.hash.slice(1), 'X-Viewer': 'parallel-viewer' },
  });
  assert.equal(response.status, credentials === url ? 200 : 401);
  return response.json();
}

test('two named MCP workspaces keep control, input and lifetimes independent', { timeout: 90_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-parallel-'));
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  for (const key of ['SPAREMOUSE_EXECUTABLE_PATH', 'SPAREMOUSE_NO_SANDBOX', 'PLAYWRIGHT_BROWSERS_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const design = workspace('Design', env);
  const qa = workspace('QA', env);
  t.after(async () => {
    await Promise.all([design.client.close(), qa.client.close()]);
    assert.deepEqual(await readdir(dir), []);
    await rmdir(dir);
  });

  const [left, right] = await Promise.all([design.start(), qa.start()]);
  const active = await watch(env);
  assert.deepEqual([...active.keys()].sort(), ['Design', 'QA']);
  assert.equal(active.get('Design').pid, design.transport.pid);
  assert.equal(active.get('QA').pid, qa.transport.pid);
  const a = active.get('Design').url;
  const b = active.get('QA').url;
  assert.notEqual(a.origin, b.origin);
  assert.ok(a.hash !== b.hash);
  const [designState, qaState] = await Promise.all([state(a), state(b), state(b, a), state(a, b)]);
  assert.equal(designState.name, 'Design');
  assert.equal(qaState.name, 'QA');
  assert.notEqual(designState.id, qaState.id);

  // Both processes display the same page and field. Only the Design viewer takes control.
  const field = 'Use case for Swatch';
  await design.step(left, field);
  const browser = await viewer();
  t.after(() => browser.close());
  const page = await connect(browser, a.href);
  await page.click('#pause-task');
  await page.waitForSelector('#resume:visible');
  assert.equal((await design.call('browser_status')).mode, 'paused');
  await page.click('#take');
  await page.waitForSelector('.remote.owned');
  assert.equal((await design.call('browser_status')).mode, 'human');
  assert.equal((await design.client.callTool({ name: 'browser_inspect', arguments: {} })).isError, true);
  await page.focus('#keyboard');
  const [edited] = await Promise.all([
    qa.step(right, field, 'QA review'),
    page.keyboard.insertText('Design notes'),
  ]);
  assert.match(edited.tree, /QA review/);
  await page.click('#resume');
  await page.fill('#note', 'Design approved');
  await page.click('#return');
  await page.waitForSelector('#pause-task:visible');
  const [returned, stillRunning] = await Promise.all([design.call('browser_inspect'), qa.call('browser_inspect')]);
  assert.equal(returned.note, 'Design approved');
  assert.match(returned.tree, /Design notes/);
  assert.doesNotMatch(returned.tree, /QA review/);
  assert.equal(stillRunning.note, '');
  assert.match(stillRunning.tree, /QA review/);
  assert.doesNotMatch(stillRunning.tree, /Design notes/);

  await page.close();
  await design.client.close();
  const remaining = await watch(env);
  assert.deepEqual([...remaining.keys()], ['QA']);
  assert.ok(remaining.get('QA').url.href === b.href);
  assert.equal((await state(b)).id, qaState.id);
  const final = await qa.step(stillRunning, field, 'QA complete');
  assert.match(final.tree, /QA complete/);
});
