import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Session } from '../src/session.js';
import { windowsServer } from '../src/windows-mcp.js';
import { WindowsDriver } from '../windows/driver.js';
import { windowGuard } from '../windows/guard.js';

const win = { windowId: 47n, pid: 87, title: 'Example', appName: 'Editor', isOnScreen: true };
const button = { role: 'Button', enabled: true, actions: ['invoke'], label: 'Open' };
const edit = { role: 'Edit', enabled: true, actions: ['set_value'], is_password: false };
const delivered = { route: 'accessibility', delivery: { mode: 'background' }, effect: 'confirmed' };
const read = 'get_window_state';
const json = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

function fixture(locks = new Set()) {
  const f = { calls: [], releases: 0, reads: 0, birth: 17n, rows: [button, edit], report: delivered, window: { ...win } };
  const guard = windowGuard({
    owner: id => ({ pid: id === win.windowId ? win.pid : 9, thread: 23 }),
    started: () => f.birth,
    className: () => assert.fail('No application class restrictions'),
    foreground: () => assert.fail('No foreground checks'),
    watch: () => assert.fail('No foreground listener'),
    acquire(name) {
      if (locks.has(name)) return;
      locks.add(name);
      return () => { locks.delete(name); f.releases++; };
    },
    watchDestruction(onDestroy) {
      f.destroy = onDestroy;
      return { poll() {}, close() { f.destroy = undefined; } };
    },
  });
  const api = {
    async listWindows() { await f.onList?.(); return { windows: [f.window] }; },
    async callTool(name, raw) {
      const args = JSON.parse(raw);
      f.calls.push({ name, args });
      if (name !== read) {
        await f.onWrite?.();
        return { structuredJson: JSON.stringify(f.report), ...f.error };
      }
      const id = 'private-' + ++f.reads;
      await f.onRead?.();
      return { images: [{ dataBase64: 'c2FtcGxl', mimeType: 'image/png' }], structuredJson: JSON.stringify({
        window_id: Number(win.windowId), pid: win.pid, window_title: f.window.title, snapshot_id: id,
        elements: f.rows.map((row, i) => ({ element_index: i, element_token: id + ':' + i, ...row })),
        screenshot_frame_valid: true, ...f.metadata,
      }) };
    },
  };
  const counts = f.counts = [];
  const driver = f.driver = new WindowsDriver(api, guard, { onSdkCall: name => counts.push(name) });
  const session = f.session = new Session({ browser: driver, kind: 'mcp', windows: true, origins: [] });
  f.approve = async (write = true, screen = false) => {
    const [choice] = await driver.list();
    await session.windowCommand({ command: 'authorize', key: choice.key, epoch: session.epoch, write, screen });
  };
  f.control = target => session.control({ target, epoch: session.epoch }, 'owner');
  f.step = (snap, type = 'click', index = 0) => ({
    revision: snap.revision, action: { type, ref: snap.controls[index].ref, ...(type === 'click' ? {} : { text: '中文' }) },
  });
  return f;
}

async function connect(t, f) {
  const server = windowsServer(f.session, json);
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); await f.session.close(); });
  return async (name, args = {}, fail = false) => {
    const result = await client.callTool({ name: 'windows_' + name, arguments: args });
    assert.equal(Boolean(result.isError), fail);
    assert.doesNotMatch(JSON.stringify(result), /private-|element_token|sensitive|next_call/);
    if (!fail) return JSON.parse(result.content[0].text);
  };
}

test('Direct keeps one exclusive grant through takeover without any focus checks or timers', async t => {
  t.mock.method(globalThis, 'setInterval', () => assert.fail('Unexpected timer'));
  const locks = new Set();
  const first = fixture(locks), other = fixture(locks);
  await first.approve();
  await assert.rejects(other.approve(), /already using/);
  await first.control('human');
  await assert.rejects(other.approve(), /already using/);
  await first.control('running');
  await first.session.inspect();
  assert.equal(first.session.mode, 'running');
  await first.session.close();
  await other.approve();
  await other.session.close();
  assert.equal(locks.size, 0);
  assert.equal(first.releases + other.releases, 2);
  assert.equal(first.destroy, undefined);
});

test('MCP reads once, dispatches the original SDK token once and reads back after each action', async t => {
  const f = fixture();
  const call = await connect(t, f);
  assert.equal((await call('status')).windowsMode, 'direct');
  await call('inspect', {}, true);
  await call('status', { windowsMode: 'direct' }, true);
  await f.approve();
  let snap = await call('inspect');
  for (const [type, name, index] of [['click', 'click', 0], ['fill', 'set_value', 1], ['type', 'type_text', 1]]) {
    const request = f.step(snap, type, index);
    const before = f.reads;
    f.window.title += '*';
    const result = await call('step', request);
    assert.equal(f.reads, before + 1);
    const dispatch = f.calls.at(-2);
    assert.equal(dispatch.name, name);
    assert.deepEqual(dispatch.args, { window_id: Number(win.windowId), pid: win.pid,
      element_token: 'private-' + before + ':' + index, delivery_mode: 'background',
      ...(index ? { [type === 'fill' ? 'value' : 'text']: '中文' } : {}) });
    assert.equal(result.applied, true);
    snap = result.snapshot;
    assert.equal(snap.title, f.window.title);
    assert.notEqual(snap.revision, request.revision);
    await call('step', request, true);
  }
  assert.deepEqual(f.counts, [read, 'click', read, 'set_value', read, 'type_text', read]);
  assert.deepEqual(f.counts, f.calls.map(c => c.name));
  assert.ok(f.calls.filter(c => c.name === read).every(c => c.args.include_screenshot === false));
});

test('Direct uses SDK capabilities and opaque tokens, withholding protected controls, images and ungranted writes', async () => {
  const f = fixture();
  f.rows = [{ ...button, role: 'Hyperlink', in_web_content: true, element_token: 'private-opaque' },
    { ...edit, value: 'sensitive', is_password: true }, { ...button, parent_index: 1, label: 'sensitive' },
    { ...edit, is_password: undefined, label: 'sensitive' }, { ...button, label: 'Restore' },
    { ...button, element_token: undefined }, { ...button, enabled: false }];
  f.metadata = { observations: [{ role: 'Text', label: 'sensitive', parent_index: 1 }] };
  await f.approve(true, true);
  const snap = await f.session.inspect();
  assert.doesNotMatch(JSON.stringify(snap), /private-|sensitive/);
  assert.equal(snap.image, undefined);
  assert.equal(snap.controls.filter(c => c.ref).length, 1);
  const { revision, action } = f.step(snap);
  await f.session.perform(revision, action);
  assert.equal(f.calls.at(-1).args.element_token, 'private-opaque');
  await f.session.close();
  const ro = fixture();
  await ro.approve(false, false);
  const result = await ro.session.inspect();
  assert.ok(result.controls.every(c => !c.ref));
  await assert.rejects(ro.session.picture(result.revision));
  await assert.rejects(ro.session.perform(result.revision, action));
  assert.equal(ro.calls.length, 1);
  await ro.session.close();
});

test('an incomplete UIA tree cannot establish that an approved image is free of protected fields', async () => {
  const f = fixture();
  await f.approve(false, true);
  for (f.metadata of [{ elements_complete: false }, { observations_truncated: true }, { truncated: true }, { degraded: true }]) {
    assert.equal((await f.session.inspect()).image, undefined);
  }
  f.metadata = {};
  assert.ok((await f.session.inspect()).image);
  await f.session.close();
});

test('only a specific no-dispatch refusal allows refreshing an expired token without pausing', async t => {
  for (const code of ['stale_element_token', 'invalid_element_token', 'target_changed']) {
    const f = fixture();
    const call = await connect(t, f);
    await f.approve();
    const snap = await call('inspect');
    f.report = { effect: 'refused', error: { code, hint: 'sensitive' } };
    f.error = { isError: true };
    const outcome = await call('step', f.step(snap));
    assert.equal(outcome.applied, false);
    assert.match(outcome.next, /inspect/i);
    assert.equal(outcome.snapshot, null);
    assert.equal((await call('status')).mode, 'running');
    const next = await call('inspect');
    assert.notEqual(next.controls[0].ref, snap.controls[0].ref);
    await call('step', f.step(snap), true);
    const expired = await call('step', { ...f.step(snap), revision: next.revision });
    assert.equal(expired.applied, false);
    assert.equal(f.session.mode, 'running');
    assert.deepEqual(f.calls.map(c => c.name), [read, 'click', read]);
  }
});

test('the SDK snapshot-store refusal is distinct from a generic tool error or contradictory delivery', async t => {
  const refusal = { status: 'refused', refusal: { code: 'stale_element_token', message: 'sensitive' } };
  for (const [report, stale] of [[refusal, true], [{}, false], [{ ...refusal, ...delivered }, false],
    [{ ...refusal, effect: 'refused', delivery: { mode: 'background', delivered_count: 1 },
      route: 'accessibility' }, false]]) {
    const f = fixture();
    const call = await connect(t, f);
    await f.approve();
    f.report = report;
    f.error = { isError: true, errorCode: 'stale_element_token', text: 'sensitive' };
    const result = await call('step', f.step(await call('inspect')));
    assert.equal(result.applied, stale ? false : null);
    assert.equal(result.effect, stale ? 'refused' : 'unknown');
    assert.equal(f.session.mode, stale ? 'running' : 'paused');
    assert.deepEqual(f.calls.map(c => c.name), [read, 'click']);
  }
});

test('a stale window selection or incorrect SDK window id cannot be rebound after handback', async () => {
  const f = fixture();
  f.onList = () => f.destroy?.(win.windowId);
  assert.deepEqual(await f.driver.list(), []);
  f.onList = undefined;
  const [choice] = await f.driver.list();
  f.destroy(win.windowId);
  await assert.rejects(f.driver.attach({ key: choice.key, write: true, screen: false }));
  await f.approve();
  f.metadata = { window_id: 99 };
  await assert.rejects(f.session.inspect(), /instance changed/);
  f.metadata = {};
  await assert.rejects(f.control('running'), /instance changed/);
  assert.match(f.session.status().reason, /instance changed/);
  await f.session.close();
});

test('a ref from a different native worker cannot dispatch against an equal revision', async () => {
  const a = fixture(), b = fixture();
  await a.approve();
  await b.approve();
  const [first, second] = await Promise.all([a.session.inspect(), b.session.inspect()]);
  assert.equal(first.revision, second.revision);
  const { revision, action } = a.step(first);
  assert.equal((await b.session.perform(revision, action)).effect, 'refused');
  assert.deepEqual(b.calls.map(c => c.name), [read]);
  await Promise.all([a.session.close(), b.session.close()]);
});

test('refusing a malformed observation never discloses a provider diagnostic', async t => {
  const f = fixture();
  const call = await connect(t, f);
  await f.approve();
  const first = await call('inspect');
  f.onRead = () => { throw new Error('sensitive'); };
  f.report = { ...delivered, effect: 'unverifiable' };
  const outcome = await call('step', f.step(first));
  assert.equal(outcome.applied, null);
  assert.equal(outcome.effect, 'unverifiable');
  assert.match(outcome.observationError, /verify|read/i);
  assert.equal(f.session.mode, 'paused');
  assert.deepEqual(f.calls.map(c => c.name), [read, 'click', read]);
});

test('Direct keeps uncertain background effects open for observation and never infers success from a change', async t => {
  for (const effect of ['unverifiable', 'partial', 'suspected_noop']) {
    const f = fixture();
    const call = await connect(t, f);
    await f.approve();
    const snap = await call('inspect');
    f.report = { ...delivered, effect, next_call: { tool: 'click' } };
    f.onWrite = () => { f.rows = [{ ...button, label: 'Different' }]; };
    const result = await call('step', f.step(snap));
    assert.equal(result.effect, effect);
    assert.equal(result.applied, null);
    assert.match(result.next, /check/i);
    assert.ok(result.snapshot);
    await call('inspect');
    assert.deepEqual(f.calls.map(c => c.name), [read, 'click', read, read]);
  }
});

test('background refusals and generic failures never trigger fallback or a guessed stale result', async t => {
  for (const report of [{ effect: 'refused', error: { code: 'unsupported' } },
    { ...delivered, delivery: undefined }, { ...delivered, route: 'global_input' },
    { ...delivered, delivery: { mode: 'foreground' } }, { error: 'stale_element_token' }]) {
    const f = fixture();
    const call = await connect(t, f);
    await f.approve();
    f.report = report;
    const result = await call('step', f.step(await call('inspect')));
    assert.equal(result.applied, report.effect === 'refused' ? false : null);
    assert.equal(f.session.mode, 'paused');
    assert.ok(!result.snapshot);
    await call('inspect', {}, true);
    assert.deepEqual(f.calls.filter(c => c.name !== read).map(c => c.args.delivery_mode), ['background']);
  }
});

test('Direct preserves the action outcome if a separate read fails, even after a delayed reply', async t => {
  for (const effect of ['confirmed', 'unverifiable']) {
    const f = fixture();
    const call = await connect(t, f);
    await f.approve();
    const snap = await call('inspect');
    f.report = { ...delivered, effect };
    f.onRead = async () => {
      await new Promise(resolve => setImmediate(resolve));
      f.metadata = { pid: 88 };
    };
    const result = await call('step', f.step(snap));
    assert.equal(result.effect, effect);
    assert.equal(result.applied, effect === 'confirmed' ? true : null);
    assert.equal(result.snapshot, null);
    assert.ok(result.observationError);
    assert.equal(f.session.mode, 'paused');
    assert.deepEqual(f.calls.map(c => c.name), [read, 'click', read]);
  }
});

test('destroying and reusing an HWND on the same thread or recycling a PID invalidates the grant', async () => {
  for (const change of [f => f.destroy(win.windowId), f => { f.birth++; }]) {
    const f = fixture();
    await f.approve();
    const { revision, action } = f.step(await f.session.inspect());
    change(f);
    await assert.rejects(f.session.perform(revision, action));
    assert.equal(f.session.mode, 'paused');
    f.birth = 17n;
    await assert.rejects(f.control('running'));
    assert.deepEqual(f.calls.map(c => c.name), [read]);
    await f.session.close();
  }
});

test('Direct drains a dispatched write on takeover and drops a late read on revoke', async t => {
  const f = fixture();
  const call = await connect(t, f);
  await f.approve(true, true);
  const snap = await call('inspect');
  const start = Promise.withResolvers(), finish = Promise.withResolvers();
  f.onWrite = () => { start.resolve(); return finish.promise; };
  const pending = call('step', f.step(snap), true);
  await start.promise;
  const handoff = f.control('human');
  await call('inspect', {}, true);
  finish.resolve();
  await Promise.all([pending, handoff]);
  assert.equal(f.session.mode, 'human');
  await f.control('running');
  await call('step', f.step(snap), true);
  const fresh = await call('inspect');
  assert.notEqual(fresh.controls[0].ref, snap.controls[0].ref);
  const reading = Promise.withResolvers(), done = Promise.withResolvers();
  f.onRead = () => { reading.resolve(); return done.promise; };
  const late = call('inspect', {}, true);
  await reading.promise;
  await f.session.windowCommand({ command: 'revoke', epoch: f.session.epoch });
  done.resolve();
  await late;
  assert.equal(f.session.view().windows.snapshot, undefined);
  assert.equal(f.session.mode, 'closed');
  assert.equal(f.calls.filter(c => c.name !== read).length, 1);
});
