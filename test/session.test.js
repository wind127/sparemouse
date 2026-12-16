import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Session } from '../src/session.js';

function setup(overrides = {}, kind = 'mcp') {
  const calls = [];
  const browser = {
    close: async () => {},
    act: async action => { calls.push(action); },
    input: async action => { calls.push(action); },
    observe: async () => ({ tree: 'draft', title: 'Editor', url: 'https://demo.test/' }),
    screenshot: async () => Buffer.from('pixels'),
    ...overrides
  };
  const session = new Session({ browser, kind, origins: ['https://demo.test'] });
  const control = (target, client = 'operator') => session.control({ epoch: session.epoch, target }, client);
  return { calls, session, control };
}

test('a revision works once and simultaneous requests do not queue', async () => {
  const { session, calls } = setup();
  const { revision } = await session.inspect();
  const action = { type: 'click', ref: 'e2' };
  const done = session.perform(revision, action);
  await assert.rejects(session.perform(revision, action));
  await done;
  await assert.rejects(session.perform(revision, action), /Stale/);
  assert.deepEqual(calls, [action]);
});

test('unsolicited navigation or same-URL document replacement revokes old coordinates', async () => {
  const { session } = setup();
  const { revision } = await session.inspect();
  session.navigated();
  await assert.rejects(session.picture(revision), /Stale/);
  await assert.rejects(session.perform(revision, { type: 'point', x: 40, y: 50 }), /Stale/);
});

test('a navigation while observing never stamps old elements with a new revision', async () => {
  const { session } = setup({ observe: async () => { session.navigated(); return { tree: 'old' }; } });
  await assert.rejects(session.inspect(), /changed/i);
});

test('request cancellation drains outstanding work and leaves no old input to replay', async () => {
  const started = Promise.withResolvers();
  const drain = Promise.withResolvers();
  const { session, calls } = setup({
    act: async (action, signal) => {
      started.resolve(signal);
      await drain.promise;
      signal.throwIfAborted();
      calls.push(action);
    },
  });
  const controller = new AbortController();
  const { revision } = await session.inspect();
  const old = { type: 'press', key: 'Enter' };
  const pending = session.perform(revision, old, controller.signal);
  const signal = await started.promise;
  controller.abort();
  assert.equal(signal.aborted, true);
  await assert.rejects(session.inspect(), /in progress/);
  drain.resolve();
  await assert.rejects(pending, /cancel/i);
  await assert.rejects(session.perform(revision, old), /Stale/);
  const fresh = await session.inspect();
  const next = { type: 'press', key: 'Tab' };
  await session.perform(fresh.revision, next);
  assert.deepEqual(calls, [next]);
});

test('pause interrupts a pending agent action and takeover drains it before acknowledging', async () => {
  const started = Promise.withResolvers();
  const drain = Promise.withResolvers();
  let aborted = false;
  const { session, control } = setup({
    act: async (_, signal) => {
      signal.onabort = () => { aborted = true; };
      started.resolve();
      return drain.promise; // Simulate an already dispatched, uninterruptible operation.
    }
  });
  const { revision } = await session.inspect();
  const step = session.perform(revision, { type: 'press', key: 'Enter' }, new AbortController().signal);
  const refused = assert.rejects(step, /Control changed/);
  await started.promise;
  const takeover = control('human');
  assert.equal(aborted, true);
  assert.equal(session.mode, 'switching');
  await assert.rejects(session.inspect(), /unavailable/);
  await assert.rejects(control('running'));
  await assert.rejects(session.input({ epoch: session.epoch }, 'operator'));
  drain.resolve();
  await Promise.all([takeover, refused]);
  assert.equal(session.mode, 'human');
  await control('running');
  await assert.rejects(session.perform(revision, { type: 'press', key: 'Enter' }), /Stale/);
});

test('help ends promptly and neither a second viewer nor a previous owner can write', async () => {
  const { session, calls, control } = setup();
  const { revision } = await session.inspect();
  await session.requestHelp(revision, 'Review this field');
  assert.equal(session.mode, 'paused');
  await control('human', 'A');
  const first = { epoch: session.epoch, action: { type: 'type', text: 'edit' } };
  await assert.rejects(session.input(first, 'B'));
  await assert.rejects(session.inspect());
  await assert.rejects(session.picture(revision));
  await assert.rejects(control('running', 'B'));
  await session.input(first, 'A');
  await control('paused', 'B');
  await control('human', 'B');
  await assert.rejects(session.input(first, 'A'));
  await assert.rejects(session.input(first, 'B'));
  await session.control({ target: 'running', epoch: session.epoch, note: 'Fixed' }, 'B');
  assert.deepEqual(calls, [first.action]);
  assert.equal((await session.inspect()).note, 'Fixed');
});

test('a built-in task stops between atomic steps and does not replay its first input', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { session, calls, control } = setup({}, 'demo');
  const job = session.run(async ({ act }) => {
    await act('first');
    entered.resolve();
    await release.promise;
    await act('second');
  });
  await entered.promise;
  await control('paused');
  release.resolve();
  await setImmediate();
  assert.deepEqual(calls, ['first']);
  await control('human');
  await session.input({ epoch: session.epoch, action: 'manual' }, 'operator');
  await control('running');
  await job;
  assert.equal(session.mode, 'done');
  assert.deepEqual(calls, ['first', 'manual', 'second']);
});

test('saved notes require the current desktop owner throughout export', async () => {
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const browser = { notes: () => { started.resolve(); return pending.promise; } };
  const session = new Session({ browser, desktop: true, kind: 'mcp', origins: [] });
  await assert.rejects(session.savedFile('notes', 0, 'one'), /Take control/);
  await session.control({ epoch: session.epoch, target: 'human' }, 'one');
  await assert.rejects(session.savedFile('notes', session.epoch, 'two'), /Take control/);
  await assert.rejects(session.savedFile('sheet', session.epoch, 'two'), /Take control/);
  await assert.rejects(session.savedFile('anything', session.epoch, 'one'), /Unknown/);
  const read = session.savedFile('notes', session.epoch, 'one');
  await started.promise;
  const pause = session.control({ epoch: session.epoch, target: 'paused' }, 'two');
  pending.resolve('private');
  await assert.rejects(read, /Control changed/);
  await pause;
  assert.equal(session.mode, 'paused');
  await session.control({ epoch: session.epoch, target: 'human' }, 'two');
  assert.equal(await session.savedFile('notes', session.epoch, 'two'), 'private');
});
