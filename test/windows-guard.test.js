import assert from 'node:assert/strict';
import test from 'node:test';

const w = { pid: 240, windowId: 99n };
async function fixture() {
  const { windowGuard } = await import('../windows/guard.js');
  const state = { visible: true, enabled: true, cloaked: 0, active: 500, pid: w.pid,
    birth: 12n, iconic: false, handlesClosed: 0, className: 'ApplicationFrameWindow' };
  const guard = windowGuard({
    className: () => state.className,
    foreground: () => state.active,
    owner: id => ({ thread: 77, pid: BigInt(id) === w.windowId ? state.pid : 78 }),
    visible: () => state.visible, enabled: () => state.enabled, iconic: () => state.iconic,
    cloaked: () => state.cloaked, started: () => state.birth,
    acquire: () => state.acquired ? null : (state.acquired = true, () => { state.handlesClosed++; }),
  });
  return { state, guard };
}

test('a Windows target must be a real, enabled background window of the selected process', async () => {
  const { state, guard } = await fixture();
  assert.ok(guard.safe(w));
  const identity = guard.identity(w);
  assert.ok(identity);
  state.birth++;
  assert.notEqual(guard.identity(w), identity);
  for (const [field, value] of Object.entries({ iconic: true, enabled: false, visible: false,
    cloaked: 1, active: 99, pid: 34 })) {
    const old = state[field];
    state[field] = value;
    assert.equal(guard.safe(w), false, field);
    state[field] = old;
  }
  state.active = 0;
  assert.equal(guard.safe(w), false, 'missing desktop cannot be assumed safe');
  state.active = 78;
  assert.equal(guard.safe({ ...w, pid: 78, windowId: 452n }), false, 'foreground sibling');
  state.birth = undefined;
  assert.equal(guard.identity(w), undefined);
});

test('WPF hosts and windows of unknown class cannot be approved for input', async () => {
  const { state, guard } = await fixture();
  assert.equal(guard.canWrite(w), true);
  state.className = 'Notepad';
  assert.equal(guard.canWrite(w), true);
  for (const name of ['HwndWrapper[App.exe;;test]', '', undefined]) {
    state.className = name;
    assert.equal(guard.canWrite(w), false);
    assert.equal(guard.safe(w), true, 'read access remains available');
  }
});

test('the same native window cannot be claimed by a second worker', async () => {
  const { state, guard } = await fixture();
  const unlock = guard.lock(w);
  assert.equal(guard.lock(w), null);
  unlock();
  assert.equal(state.handlesClosed, 1);
});

test('a foreground notification stays latched even when direct samples miss it', async () => {
  const { windowGuard } = await import('../windows/guard.js');
  const pending = [];
  let closed = 0;
  const guard = windowGuard({
    owner: id => ({ pid: id === 99n ? 240 : 7 }),
    foreground: () => 700, visible: () => true, enabled: () => true, iconic: () => false, cloaked: () => 0,
    acquire: () => () => { closed++; },
    watch(target) {
      assert.equal(target.pid, 240);
      return {
        poll() { return pending.shift(); },
        close() { closed++; },
      };
    },
  });
  const unlock = guard.lock(w);
  assert.ok(guard.safe(w));
  pending.push(true);
  assert.equal(guard.safe(w), false);
  assert.equal(guard.safe(w), false, 'cannot silently clear a brief conflict');
  guard.rearm();
  assert.equal(guard.safe(w), true);
  unlock();
  assert.equal(closed, 2);
});
