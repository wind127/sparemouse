import assert from 'node:assert/strict';
import test from 'node:test';
import { WindowsDriver } from '../windows/driver.js';
import { trial } from './windows-notepad.js';

async function run({ change, blank = true, effect = 'unverifiable', lag = 0 } = {}) {
  const actions = [];
  const target = { title: 'SpareMouse-fixture', pid: 99, windowId: 88n, appName: 'Notepad', isOnScreen: true };
  const guard = { identity: () => 'fixture', lock: () => () => {} };
  let reads = 0, serial = 0;
  const report = await trial({
    pid: target.pid, marker: target.title,
    checkBlank: async () => blank, wait: async () => {},
    openWindows: async options => new WindowsDriver({
      listWindows: async () => ({ windows: [target] }),
      async callTool(name, raw) {
        const args = JSON.parse(raw);
        if (name !== 'get_window_state') {
          actions.push({ name, token: args.element_token, text: args.text, delivery: args.delivery_mode });
          return { structuredJson: JSON.stringify({ effect, route: 'accessibility', delivery: { mode: 'background' } }) };
        }
        const added = actions.length && ++reads > lag;
        const controls = [{ role: 'TabItem', label: target.title, selected: !added },
          { role: 'Button', label: 'New tab', actions: ['invoke'] },
          { role: 'Document', actions: ['set_value'], value: added ? actions[1]?.text ?? '' : 'draft' }];
        if (added) controls.push({ role: 'TabItem', label: 'Untitled', selected: true });
        const snap = { controls, truncated: false };
        if (added) change?.(snap, actions.length);
        const id = 'private-' + ++serial;
        return { structuredJson: JSON.stringify({
          pid: target.pid, window_id: Number(target.windowId), window_title: target.title,
          snapshot_id: id, truncated: snap.truncated,
          elements: controls.map((row, i) => ({ ...row, enabled: true, element_index: i, element_token: id + ':' + i })),
        }) };
      },
    }, guard, options),
  });
  return { actions, report };
}

test('Direct uses one initial snapshot and one readback per action in the two-tab fixture', async () => {
  const { actions, report } = await run();
  assert.equal(report.windowsMode, 'direct');
  assert.equal(report.failure, null);
  assert.deepEqual(report.sdk, { click: 1, type_text: 1, set_value: 0, get_window_state: 3 });
  assert.deepEqual(actions.map(a => [a.name, a.token, a.delivery]), [
    ['click', 'private-1:1', 'background'], ['type_text', 'private-2:2', 'background'],
  ]);
});

test('Notepad uses a fresh ref after a delayed tab update and separates delivery from verification', async () => {
  const { actions, report } = await run({ lag: 2 });
  assert.deepEqual(actions, [
    { name: 'click', token: 'private-1:1', delivery: 'background', text: undefined },
    { name: 'type_text', token: 'private-4:2', delivery: 'background',
      text: '《等风》\n\n一院蝉声暑未消，\n倚门人倦扇轻摇。\n晚风也是贪玩客，\n躲在邻家弄芭蕉。' },
  ]);
  assert.equal(report.failure, null);
  assert.deepEqual(report.effects, ['unverifiable', 'unverifiable']);
  assert.deepEqual(report.sdk, { click: 1, type_text: 1, set_value: 0, get_window_state: 5 });
  assert.equal(report.initialTabs, 1);
  assert.equal(report.finalTabs, 2);
  assert.doesNotMatch(JSON.stringify(report), /SpareMouse-fixture|等风|draft|private/);
});

test('Notepad checks the actual tab state after inconclusive delivery without retrying', async () => {
  for (const effect of ['partial', 'suspected_noop']) {
    const { report } = await run({ effect });
    assert.equal(report.failure, null);
    assert.deepEqual(report.effects, [effect, effect]);
    assert.deepEqual(report.sdk, { click: 1, type_text: 1, set_value: 0, get_window_state: 3 });
    const delayed = await run({ effect, lag: 100 });
    assert.equal(delayed.report.failure, 'new-tab-selection');
    assert.equal(delayed.report.sdk.click, 1);
    assert.equal(delayed.report.sdk.type_text, 0);
  }
});

test('an extra tab after typing fails the trial without another write', async () => {
  const { actions, report } = await run({
    effect: 'confirmed',
    change(snapshot, n) { if (n === 2) snapshot.controls.push({ role: 'TabItem' }); },
  });
  assert.equal(report.failure, 'final-tabs');
  assert.deepEqual(report.effects, ['confirmed', 'confirmed']);
  assert.equal(actions.length, 2);
  assert.equal(report.finalTabs, 3);
});

test('Notepad stops after one click on insufficient tab, selection, blank or delivery evidence', async () => {
  for (const options of [
    { change: s => { s.controls[0].selected = true; } },
    { change: s => { delete s.controls.at(-1).selected; } },
    { change: s => { s.controls[0].label = 'other'; } },
    { change: s => { s.controls[2].value = 'not empty'; } },
    { change: s => { s.controls.push({ role: 'TabItem' }); } },
    { change: s => { s.truncated = true; } },
    { blank: false }, { lag: 100 }, { effect: 'refused' },
  ]) {
    const { actions, report } = await run(options);
    assert.ok(report.failure);
    assert.equal(actions.length, 1);
    assert.equal(report.handbacks, 0);
    if (options.effect === 'refused') {
      assert.equal(report.pauses, 1);
      assert.equal(report.mode, 'paused');
    }
  }
});
