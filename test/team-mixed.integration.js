// Linux CI only. The two local workers use the offline demo and the prebuilt desktop image.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { startDesk } from '../src/server.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));
const press = key => ({ type: 'press', key });
const type = text => ({ type: 'type', text });

// Only report fixed categories. CLI errors and MCP messages can contain private data.
const cliMarkers = [
  ['SpareMouse is ready.', 'ready'],
  ['SpareMouse: ', 'startup error'],
  ['Could not start a headless browser', 'browser launch failed'],
  ['Navigation timed out', 'navigation timeout'],
  ['Docker command failed', 'Docker command failed'],
  ['Cannot start the desktop', 'Docker daemon unavailable'],
  ['Linux desktop worker exited', 'container exited'],
  ['Desktop worker timed out', 'desktop timeout'],
  ['Could not start the virtual display', 'Xvfb failed'],
  ['Could not start the window manager', 'Openbox failed'],
  ['Could not find the application window', 'window timeout'],
  ['The application closed before opening', 'application exited'],
];

async function until(read, ready, description) {
  const deadline = Date.now() + 20000;
  do {
    const value = await read();
    if (ready(value)) return value;
    await delay(150);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}

function worker(name, env, privateToPeer, ...options) {
  const client = new Client({ name: 'mixed-' + name, version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--worker', '--name', name, ...options], env, stderr: 'pipe',
  });
  let status = 'unknown', tail = '';
  transport.stderr.setEncoding('utf8').on('data', chunk => {
    const text = tail + chunk;
    for (const [marker, label] of cliMarkers) if (text.includes(marker)) status = label;
    tail = text.slice(-64); // A marker can span two chunks.
  });
  async function request(stage, send) {
    const start = Date.now();
    try { return await send(); }
    catch (error) {
      const reason = error?.code === ErrorCode.ConnectionClosed ? 'connection closed'
        : error?.code === ErrorCode.RequestTimeout ? 'request timeout' : 'request failed';
      assert.fail(`${name} ${stage} ${reason} after ${Date.now() - start} ms (CLI ${status})`);
    }
  }
  async function call(tool, args = {}, denied = false) {
    const stage = tool === 'browser_step' ? tool + ' ' + args.action.type : tool;
    const result = await request(stage, () => client.callTool({ name: tool, arguments: args }, undefined, { timeout: 30000 }));
    const json = JSON.stringify(result);
    assert.ok(!/[a-f0-9]{64}/i.test(json) && !json.includes(privateToPeer), 'Unexpected private worker data');
    assert.equal(Boolean(result.isError), denied, name + ' ' + stage);
    if (!denied) return JSON.parse(result.content[0].text);
  }
  async function claim(taskId, input = '') {
    const work = await call('task_next', { waitMs: 15000 });
    assert.equal(work.taskId, taskId);
    assert.equal(work.input, input);
    return work;
  }
  async function step(snapshot, ...actions) {
    for (const action of actions) {
      const result = await call('browser_step', { revision: snapshot.revision, action });
      assert.ok(result.applied && result.snapshot?.revision > snapshot.revision);
      snapshot = result.snapshot;
    }
    return snapshot;
  }
  return {
    client, transport, call, claim, step, inspect: () => call('browser_inspect'),
    start: () => request('connect', () => client.connect(transport, { timeout: 90000 })),
    finish: ({ taskId, epoch }, { revision }, result, deny) => call('task_finish', { taskId, epoch, revision, result }, deny),
  };
}

function edit(snapshot, label, text) {
  const line = snapshot.tree.split('\n').find(row => row.includes('"' + label + '"'));
  const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
  assert.ok(ref, 'Missing ' + label);
  return text === undefined ? { type: 'click', ref } : { type: 'fill', ref, text };
}

test('a team sends an explicit quote to Linux and returns only its approval to the browser', {
  timeout: 180000, skip: process.platform !== 'linux' && 'Requires a Linux Docker runner',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-team-mixed-'));
  const previous = process.env.SPAREMOUSE_RUNTIME_DIR;
  process.env.SPAREMOUSE_RUNTIME_DIR = dir;
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  for (const key of ['SPAREMOUSE_EXECUTABLE_PATH', 'SPAREMOUSE_NO_SANDBOX', 'PLAYWRIGHT_BROWSERS_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const localWeb = 'Private browser draft', localDesk = '本机草稿 / Private notes';
  const web = worker('Scout', env, localDesk);
  const desk = worker('Ledger', env, localWeb, '--desktop');
  let service;
  t.after(async () => {
    try { await service?.close(); }
    finally {
      if (previous === undefined) delete process.env.SPAREMOUSE_RUNTIME_DIR;
      else process.env.SPAREMOUSE_RUNTIME_DIR = previous;
      await Promise.all([web.client.close(), desk.client.close()]);
      assert.deepEqual(await readdir(dir), []);
      await rmdir(dir);
    }
  });
  await Promise.all([web.start(), desk.start()]);
  service = await startDesk({ kind: 'team', jobs: 2 });
  const { team } = service;
  const view = () => team.view();
  const { workers } = await until(view, v => v.workers.length === 2, 'worker discovery');
  const browser = workers.find(w => w.pid === web.transport.pid);
  const desktop = workers.find(w => w.pid === desk.transport.pid);
  assert.ok(browser && !browser.desktop && desktop?.desktop && browser.id !== desktop.id);
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/.test(desktop.link));
  const url = new URL(desktop.link);
  async function operator(command, fields = {}) {
    const headers = { Authorization: 'Bearer ' + url.hash.slice(1), 'X-Viewer': 'mixed-team-operator', 'Content-Type': 'application/json' };
    const options = { headers, redirect: 'error', signal: AbortSignal.timeout(15000) };
    const { epoch, id } = await (await fetch(url.origin + '/state', options)).json();
    assert.equal(id, desktop.id);
    const reply = await fetch(url.origin + '/command', { ...options, method: 'POST',
      body: JSON.stringify({ id, epoch, command, ...fields }) });
    assert.equal(reply.status, 200, command);
    return reply.json();
  }
  async function add(worker, title, after) {
    const { ids } = await team.command({ action: 'add', kind: 'agent', workerId: worker.id, title, instructions: title, after });
    return ids[0];
  }
  // The first pair can work simultaneously. Only the explicit result crosses workers.
  const quote = await add(browser, 'Read the Swatch price');
  const draft = await add(desktop, 'Save a private note');
  const budget = await add(desktop, 'Record the price and request approval', quote);
  const publish = await add(browser, 'Update the shortlist with the approval', budget);
  const [scout, ledger] = await Promise.all([web.claim(quote), desk.claim(draft)]);
  const catalog = await web.inspect();
  const notes = await until(desk.inspect, s => /Notes\.txt.*Mousepad/i.test(s.title), 'Mousepad');
  assert.equal(catalog.url, 'https://demo.test/');
  assert.equal(notes.url, 'desktop://linux/');
  const [added, saved] = await Promise.all([
    web.step(catalog, edit(catalog, 'Add Swatch')),
    desk.step(notes, { type: 'point', x: 320, y: 220 }, type(localDesk), press('ControlOrMeta+S')),
  ]);
  const field = 'Use case for Swatch';
  const page = await web.step(added, edit(added, field, localWeb));
  const price = page.tree.match(/article "Swatch, \$(\d+) per month,/)?.[1];
  assert.equal(price, '9');
  await desk.finish(ledger, saved, 'Ready');
  await web.finish(scout, page, price);

  const ticket = await desk.claim(budget, price);
  await desk.step(await desk.inspect(), { type: 'click', ref: 'e2' });
  const sheet = await until(desk.inspect, s => /Sheet\.gnumeric/i.test(s.title), 'Gnumeric');
  await desk.step(sheet, type('工具'), press('ArrowRight'), type('月费'), press('ArrowDown'),
    type(ticket.input), press('ArrowLeft'), type('Swatch'), press('ControlOrMeta+S'));
  const file = await until(desk.inspect, s => /Sheet\.gnumeric/i.test(s.title) && !s.title.includes('*'), 'saved workbook');
  await desk.call('browser_request_help', { revision: file.revision, reason: 'Verify notes and price' });
  await operator('control', { target: 'human' });
  await desk.call('browser_inspect', {}, true);
  await desk.finish(ticket, file, 'Too early', true);
  const held = await until(() => team.view(true), v => v.tasks.find(row => row.id === budget)?.mode === 'human', 'takeover');
  assert.ok(!held.tasks.find(row => row.id === budget).image);
  assert.equal(held.tasks.find(row => row.id === publish).state, 'queued');
  assert.equal((await operator('notes')).text, localDesk);
  const { csv } = await until(() => operator('sheet'), data => data.csv.includes('Swatch'), 'exported cells');
  assert.equal(csv, '\uFEFF"工具","月费"\r\n"Swatch","9"\r\n');
  const approval = '已确认 Swatch · USD ' + csv.match(/"(\d+)"\r\n$/)[1];
  await operator('control', { target: 'running', note: approval });
  await desk.finish(ticket, file, 'Stale', true);
  const renewed = await desk.claim(budget, price);
  assert.ok(renewed.epoch > ticket.epoch);
  const checked = await desk.inspect();
  assert.equal(checked.note, approval);
  await desk.finish(renewed, checked, checked.note);

  const final = await web.claim(publish, approval);
  await desk.client.close();
  await until(view, v => v.workers.length === 1 && v.workers[0].id === browser.id, 'desktop exit');
  assert.equal((await readdir(dir)).length, 1);
  const prior = await web.inspect();
  assert.ok(prior.tree.includes(localWeb));
  const updated = await web.step(prior, edit(prior, field, final.input));
  assert.ok(updated.tree.includes(approval) && !updated.tree.includes(localWeb));
  await web.finish(final, updated, final.input);
  const done = await until(view, v => v.tasks.every(row => row.state === 'done'), 'four acknowledged tasks');
  assert.deepEqual(done.tasks.map(row => row.result), [price, 'Ready', approval, approval]);
});
