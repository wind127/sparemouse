import assert from 'node:assert/strict';
import test from 'node:test';

const sample = { pid: 240, windowId: 981343n, appName: 'calc.exe', title: 'Example', isOnScreen: true };
const button = { role: 'Button', actions: ['invoke'], automation_id: 'btn7', label: 'Seven', enabled: true };
const edit = { role: 'Edit', actions: ['set_value'], enabled: true, is_password: false, label: 'Text' };

async function fixture(rows = [button, edit], nativeGuard) {
  const { WindowsDriver } = await import('../windows/driver.js');
  const fixture = { rows, requests: [], serial: 0, identity: 'birth-1', safe: true, windows: [sample],
    metadata: {}, result: { structuredJson: JSON.stringify({ effect: 'confirmed', route: 'accessibility',
      delivery: { mode: 'background' } }) } };
  const api = {
    async listWindows() { return { windows: fixture.windows }; },
    async callTool(tool, json) {
      const args = JSON.parse(json);
      fixture.requests.push({ tool, args });
      if (tool !== 'get_window_state') {
        await fixture.duringWrite?.();
        return fixture.result;
      }
      await fixture.beforeRead?.();
      const id = 's' + ++fixture.serial;
      return { structuredJson: JSON.stringify({
        pid: sample.pid, window_id: Number(sample.windowId), window_title: sample.title,
        snapshot_id: id, elements_complete: true,
        elements: fixture.rows.map((row, i) => ({ element_token: id + ':' + i, element_index: i, ...row })),
        observations: [{ role: 'Text', label: 'Display', value: '72' }],
        ...fixture.metadata,
      }), images: fixture.images || [] };
    }
  };
  const guard = {
    canWrite() { return fixture.writable !== false; },
    identity() { return fixture.identity; },
    safe() { return fixture.safe; },
    lock() { fixture.locked = true; return () => { fixture.locked = false; }; },
  };
  fixture.driver = new WindowsDriver(api, nativeGuard || guard);
  fixture.approve = async (options = { write: true, screen: false }) => {
    const [choice] = await fixture.driver.list();
    await fixture.driver.attach({ key: choice.key, ...options });
    return fixture.driver.observe();
  };
  return fixture;
}

test('no reads before approval, stale grants fail and the authorized window cannot change', async () => {
  const f = await fixture();
  await assert.rejects(f.driver.observe());
  const [choice] = await f.driver.list();
  assert.ok(choice.key && choice.title === sample.title);
  assert.equal(choice.windowId, undefined);
  await assert.rejects(f.driver.attach({ key: '981343', write: true, screen: false }));
  const [newChoice] = await f.driver.list();
  f.identity = 'different-process';
  await assert.rejects(f.driver.attach({ key: newChoice.key, write: true, screen: false }));
  await f.approve();
  await assert.rejects(f.driver.list());
  await assert.rejects(f.driver.attach({ key: choice.key }));
  assert.ok(f.locked);
  f.driver.close();
  assert.equal(f.locked, false);
});

test('only fresh, scoped controls reach Cua with explicit background delivery', async () => {
  const f = await fixture();
  const first = await f.approve();
  assert.equal(first.controls.at(-1).value, '72');
  assert.doesNotMatch(JSON.stringify(first), /s1:0|element_token|981343/);
  const action = { type: 'click', ref: first.controls[0].ref };
  assert.equal((await f.driver.act(action)).effect, 'confirmed');
  const { tool, args } = f.requests.at(-1);
  assert.equal(tool, 'click');
  assert.deepEqual(args, { pid: 240, window_id: 981343, element_token: 's2:0', delivery_mode: 'background' });
  await assert.rejects(f.driver.act(action));
  for (const type of ['fill', 'type']) {
    const snapshot = await f.driver.observe();
    await f.driver.act({ type, ref: snapshot.controls[1].ref, text: '中文 17' });
    const call = f.requests.at(-1);
    assert.equal(call.tool, type === 'fill' ? 'set_value' : 'type_text');
    assert.equal(call.args.delivery_mode, 'background');
    assert.equal(call.args[type === 'fill' ? 'value' : 'text'], '中文 17');
    assert.equal(call.args.window_id, 981343);
    assert.match(call.args.element_token, /^s\d+:1$/);
  }
  assert.ok(f.requests.every(r => !r.args.include_screenshot));
});

test('a read-only host cannot be granted input by a forged viewer request or a stale selection', async () => {
  const f = await fixture();
  let [choice] = await f.driver.list();
  assert.equal(choice.canWrite, true);
  f.writable = false;
  await assert.rejects(f.driver.attach({ key: choice.key, write: true, screen: false }));
  [choice] = await f.driver.list();
  assert.equal(choice.canWrite, false);
  await assert.rejects(f.driver.attach({ key: choice.key, write: true, screen: false }));
  const view = await f.approve({ write: false, screen: false });
  assert.ok(view.controls.every(c => !c.ref));
  assert.ok(f.requests.every(r => r.tool === 'get_window_state'));
});

test('read-only mode, secrets, title bar, disabled and unverified controls get no actions', async () => {
  const ro = await fixture();
  const read = await ro.approve({ write: false, screen: false });
  assert.ok(read.controls.every(c => !c.ref));
  await assert.rejects(ro.driver.act({ type: 'click', ref: 'w1' }));
  const f = await fixture([{ ...edit, value: 'private', is_password: true }, { role: 'TitleBar' },
    { ...button, parent_index: 1 }, { ...button, enabled: false }, { ...button, actions: [] },
    { ...edit, is_password: undefined, value: 'private' }, { ...button, label: 'Close', automation_id: 'Close' },
    { ...button, label: 'private', parent_index: 0 }, { role: 'Text', label: 'private', parent_index: 0 }]);
  const snap = await f.approve();
  assert.ok(snap.controls.every(c => !c.ref));
  assert.doesNotMatch(JSON.stringify(snap), /private/);
  assert.ok(!f.requests.some(r => r.tool !== 'get_window_state'));
});

test('a changed element, active window, minimized window, modal or new owner stops input', async () => {
  for (const change of [
    f => { f.rows = [{ ...button, label: 'Submit' }]; },
    f => { f.safe = false; },
    f => { f.identity = 'new'; },
    f => { f.writable = false; },
    f => { f.metadata.window_id = 546; },
    f => { f.metadata.window_title = 'Another document'; },
    f => { f.metadata.owned_windows = [{ window_id: 907 }]; },
    f => { f.metadata.window_enabled = false; },
    f => { f.beforeRead = () => { f.safe = false; }; },
    f => { f.beforeRead = () => f.driver.suspend(); },
  ]) {
    const f = await fixture();
    const first = await f.approve();
    change(f);
    await assert.rejects(f.driver.act({ type: 'click', ref: first.controls[0].ref }));
    assert.equal(f.requests.filter(r => r.tool === 'click').length, 0);
  }
});

test('only valid window captures are shared, no screen fallback or implicit activation', async () => {
  for (const metadata of [{ screenshot_composited: true }, { screenshot_frame_valid: false },
    { screenshot_error: 'private' }, {}]) {
    const f = await fixture();
    f.metadata = { screenshot_frame_valid: true, ...metadata };
    f.images = [{ mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' }];
    const result = await f.approve({ write: false, screen: true });
    assert.equal(!!result.image, !Object.keys(metadata).length);
    assert.equal(result.controls[0].label, 'Seven');
    assert.equal(f.requests.length, 1);
  }
});

test('the UWP input shield is allowed only during native dispatch, never at a boundary or over a focus change', async () => {
  const { windowGuard } = await import('../windows/guard.js');
  let enabled = true, active = 700;
  const guard = windowGuard({
    className: () => 'ApplicationFrameWindow',
    owner: id => ({ pid: BigInt(id) === sample.windowId ? sample.pid : 7, thread: 4 }),
    started: () => 1n, acquire: () => () => {},
    foreground: () => active, visible: () => true, enabled: () => enabled, iconic: () => false, cloaked: () => 0,
  });
  const f = await fixture([button], guard);
  const snapshot = await f.approve();
  f.duringWrite = () => {
    enabled = false; // Cua temporarily disables the packaged app during UIA Invoke.
    assert.equal(f.driver.safe(), true);
    active = Number(sample.windowId);
    assert.equal(f.driver.safe(), false, 'even a shielded target must remain in the background');
    active = 700;
    enabled = true;
  };
  const click = snap => f.driver.act({ type: 'click', ref: snap.controls[0].ref });
  assert.equal((await click(snapshot)).effect, 'confirmed');
  const next = await f.driver.observe();
  enabled = false;
  assert.equal(f.driver.safe(), false);
  await assert.rejects(click(next));
  assert.equal(f.requests.filter(r => r.tool === 'click').length, 1);
  enabled = true;
  f.duringWrite = () => { enabled = false; };
  await assert.rejects(click(await f.driver.observe()), /unavailable/);
  assert.equal(f.driver.safe(), false, 'persistent disable must block observations and subsequent input');
});

test('uncertain or refused input is reported without retrying or exposing Cua diagnostics', async () => {
  for (const effect of ['refused', 'partial', 'unverifiable', 'suspected_noop', 'mystery']) {
    const f = await fixture();
    const snap = await f.approve();
    f.result = { structuredJson: JSON.stringify({ effect, summary: 'private', route: 'accessibility',
      delivery: { mode: 'background' }, next_call: { tool: 'launch_app' } }) };
    const result = await f.driver.act({ type: 'click', ref: snap.controls[0].ref });
    assert.equal(result.effect, effect === 'mystery' ? 'unknown' : effect);
    assert.doesNotMatch(JSON.stringify(result), /private|launch_app/);
    assert.equal(f.requests.filter(r => r.tool === 'click').length, 1);
  }
});

test('a success without explicit background evidence is treated as unknown and never replayed', async () => {
  for (const change of [
    { delivery: { mode: 'foreground' } }, { delivery: { mode: 'unknown' } },
    { delivery: undefined }, { route: 'global_input' }, { route: undefined }, { route: 'new-mode' },
  ]) {
    const f = await fixture();
    const snap = await f.approve();
    f.result = { structuredJson: JSON.stringify({ effect: 'confirmed', route: 'accessibility',
      delivery: { mode: 'background' }, ...change }) };
    const result = await f.driver.act({ type: 'click', ref: snap.controls[0].ref });
    assert.equal(result.effect, 'unknown');
    assert.equal(f.requests.filter(r => r.tool === 'click').length, 1);
  }
});
