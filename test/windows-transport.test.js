import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import manifest from '../windows/package.json' with { type: 'json' };
import { Session } from '../src/session.js';
import { windowsServer } from '../src/windows-mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

test('a readback timeout preserves an uncertain write and reports the crash through Windows MCP', async t => {
  const { connectDriver } = await import('../src/windows.js');
  const child = new EventEmitter();
  const events = [];
  child.kill = () => child.emit('exit', 1);
  child.send = ({ method }) => {
    events.push(method);
    if (events.length > 3) return; // The post-write observation never completes.
    const value = { attach: { write: true, screen: false }, observe: { controls: [{ ref: 'w1' }] },
      act: { effect: 'unverifiable' } }[method];
    queueMicrotask(() => child.emit('message', { value }));
  };
  const ready = connectDriver(child, { onCrash: error => session.fail(error) }, 100);
  child.emit('message', { ready: true, windowsMode: 'direct' });
  const session = new Session({ browser: await ready, kind: 'mcp', windows: true, origins: [] });
  const server = windowsServer(session, value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] }));
  const client = new Client({ name: 'timeout', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); await session.close(); });
  const call = async (name, args = {}) => JSON.parse((await client.callTool({
    name: 'windows_' + name, arguments: args })).content[0].text);
  await session.windowCommand({ command: 'authorize', key: 'key', epoch: 0, write: true, screen: false });
  const { revision } = await call('inspect');
  const step = await call('step', { revision, action: { ref: 'w1', type: 'click' } });
  assert.equal(step.effect, 'unverifiable');
  assert.equal(step.applied, null);
  assert.equal(step.snapshot, null);
  assert.match(step.observationError, /driver stopped/i);
  const status = await call('status');
  assert.equal(status.mode, 'error');
  assert.match(status.reason, /driver stopped/i);
  await assert.rejects(session.inspect());
  assert.deepEqual(events, ['attach', 'observe', 'act', 'observe']);
});

test('the private child confirms its startup policy and reports only requested SDK call names', async () => {
  const { connectDriver } = await import('../src/windows.js');
  for (const mode of ['direct', 'strict', undefined]) {
    const child = new EventEmitter();
    const calls = [];
    child.kill = () => child.emit('exit', 1);
    child.send = () => {};
    const ready = connectDriver(child, { onSdkCall: name => calls.push(name) });
    child.emit('message', { ready: true, windowsMode: mode });
    if (mode !== 'direct') {
      await assert.rejects(ready, /mode/i);
      continue;
    }
    const app = await ready;
    const pending = app.observe();
    child.emit('message', { sdkCall: 'get_window_state' });
    child.emit('message', { value: { controls: [] } });
    assert.deepEqual(await pending, { controls: [] });
    assert.deepEqual(calls, ['get_window_state']);
    const close = app.close();
    child.emit('exit', 0);
    await close;
  }
});

test('startup validates policy before launching the native driver', async () => {
  const { validateWindowsMode, createWindows } = await import('../src/windows.js');
  assert.equal(validateWindowsMode(), 'direct');
  for (const mode of [null, '', 'strict', 'strict ', 'DIRECT', 'foreground']) {
    assert.throws(() => createWindows({ windowsMode: mode }), /mode/i);
  }
});

test('native child gets Windows paths without client secrets or driver overrides', async () => {
  const { driverEnvironment } = await import('../src/windows.js');
  const env = driverEnvironment({ SystemRoot: 'system', TEMP: 'temp', Path: 'path',
    OPENAI_API_KEY: 'private', GITHUB_TOKEN: 'private', CUA_DRIVER_EMBEDDED: '0',
    NODE_OPTIONS: '--inspect', NODE_PATH: 'other', DO_NOT_TRACK: '0' });
  assert.deepEqual(env, { SystemRoot: 'system', TEMP: 'temp', Path: 'path', DO_NOT_TRACK: '1' });
});

test('only the pinned local native packages can start a driver', async () => {
  const { verifyPackages } = await import('../windows/installation.js');
  for (const arch of ['x64', 'arm64']) {
    const versions = {
      ...manifest.dependencies,
      ['@trycua/cua-driver-win32-' + arch + '-msvc']: manifest.dependencies['@trycua/cua-driver'],
      ['@koromix/koffi-win32-' + arch]: manifest.dependencies.koffi,
    };
    let changed;
    const read = async url => {
      const name = url.pathname.split('/windows/node_modules/')[1].replace('/package.json', '');
      assert.ok(versions[name]);
      return JSON.stringify({ name, version: name === changed ? '0.0.1' : versions[name] });
    };
    await verifyPackages(arch, read);
    for (changed of Object.keys(versions)) await assert.rejects(verifyPackages(arch, read));
  }
});

async function transport(timeout = 1000) {
  const { connectDriver } = await import('../src/windows.js');
  const events = [];
  const child = new EventEmitter();
  child.connected = true;
  child.send = msg => { events.push(msg); };
  child.kill = () => { child.killed = true; child.emit('exit', 1); };
  const ready = connectDriver(child, {
    onCrash: err => events.push(err.message),
  }, timeout);
  child.emit('message', { ready: true, windowsMode: 'direct' });
  return { app: await ready, child, events };
}

test('only one native call in flight, suspension does not queue behind a blocked read', async () => {
  const { app, child, events } = await transport();
  const pending = app.observe();
  await assert.rejects(app.observe(), /progress/);
  app.suspend();
  assert.deepEqual(events.map(e => e.method), ['observe', 'suspend']);
  child.emit('message', { error: 'Window changed.' });
  await assert.rejects(pending, /Window changed/);
  const close = app.close();
  child.emit('exit', 0);
  await close;
  assert.equal(events.at(-1).method, 'close');
});

test('a child crash is reported while idle and during a write', async () => {
  const { app, child, events } = await transport();
  const idle = await transport();
  idle.child.emit('exit', 1);
  assert.match(idle.events[0], /stopped/i);
  await idle.app.close();
  const call = app.act({ type: 'click', ref: 'w1' });
  child.emit('exit', 1);
  await assert.rejects(call, /stopped/i);
  assert.ok(/stopped/i.test(events.at(-1)));
  await app.close();
});

test('a hung driver is terminated, with no reconnect or automatic write retries', async () => {
  const { app, child, events } = await transport(30);
  await assert.rejects(app.act({ type: 'click', ref: 'w1' }), /stopped|timed out/);
  assert.equal(child.killed, true);
  await assert.rejects(app.observe());
  await app.close();
  assert.equal(events.filter(e => e.method === 'act').length, 1);
});

test('cancelling an action signals the worker during validation and drains the call', async () => {
  const { app, child, events } = await transport();
  const controller = new AbortController();
  const pending = app.act({ type: 'click', ref: 'w7' }, controller.signal);
  controller.abort();
  assert.deepEqual(events.map(e => e.method), ['act', 'suspend']);
  await assert.rejects(app.observe(), /progress/);
  child.emit('message', { error: 'Interrupted' });
  await assert.rejects(pending, /Interrupted/);
  const close = app.close();
  child.emit('exit', 0);
  await close;
});
