import assert from 'node:assert/strict';
import test from 'node:test';
import { windowGuard } from '../windows/guard.js';

const w = { pid: 240, windowId: 99n };

function fixture() {
  const state = { pid: w.pid, thread: 77, birth: 12n, handlesClosed: 0 };
  const guard = windowGuard({
    owner: () => ({ thread: state.thread, pid: state.pid }),
    started: () => state.birth,
    acquire(name) {
      if (state.acquired) return;
      state.acquired = name;
      return () => { state.acquired = undefined; state.handlesClosed++; };
    },
    watchDestruction(notify) {
      state.destroy = notify;
      return {
        poll() { if (state.pending) notify(state.pending); },
        close() { state.handlesClosed++; },
      };
    }
  });
  return { state, guard };
}

test('the lease checks the PID, thread, process start time and exact window id', () => {
  const { state, guard } = fixture();
  const identity = guard.identity(w);
  assert.ok(identity);
  assert.notEqual(guard.identity({ ...w, windowId: 100n }), identity);
  for (const [field, value] of Object.entries({ thread: 78, birth: 42n, pid: 34 })) {
    const old = state[field];
    state[field] = value;
    assert.notEqual(guard.identity(w), identity);
    state[field] = old;
  }
  state.birth = undefined;
  assert.equal(guard.identity(w), undefined);
});

test('the same native window cannot be claimed by a second worker', () => {
  const { state, guard } = fixture();
  const unlock = guard.lock(w);
  assert.equal(guard.lock(w), null);
  unlock();
  assert.equal(state.handlesClosed, 1);
});

test('the native bridge exposes only instance tracking and leases, with no focus or application policy', () => {
  const { state, guard } = fixture();
  assert.deepEqual(Object.keys(guard).sort(), ['close', 'identity', 'lock', 'track']);
  guard.track()([w]);
  assert.ok(guard.identity(w));
  state.pending = w.windowId;
  assert.equal(guard.identity(w), undefined);
  state.pending = undefined;
  assert.equal(guard.identity(w), undefined, 'a recycled handle cannot inherit the grant');
  guard.close();
  assert.equal(state.handlesClosed, 1);
});

test('refresh releases the previous observer and excludes candidates destroyed during enumeration', () => {
  const { state, guard } = fixture();
  const complete = guard.track();
  state.destroy(w.windowId);
  complete([w]);
  assert.equal(guard.identity(w), undefined);
  guard.track()([w]);
  assert.ok(guard.identity(w));
  assert.equal(state.handlesClosed, 1);
  guard.close();
  assert.equal(state.handlesClosed, 2);
});
