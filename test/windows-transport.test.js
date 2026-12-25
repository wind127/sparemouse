import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import manifest from '../windows/package.json' with { type: 'json' };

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
    onCrash: err => events.push(err.message), onPause: () => events.push('pause'),
  }, timeout);
  child.emit('message', { ready: true });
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

test('an unavailable target is reported even without pending MCP work', async () => {
  const { app, child, events } = await transport();
  child.emit('message', { blocked: true });
  assert.deepEqual(events, ['pause']);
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
