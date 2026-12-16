import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test, { describe } from 'node:test';
import { Session } from '../src/session.js';
import { Team } from '../src/team.js';
import { WorkerInbox } from '../src/worker.js';

async function until(read, check, message, timeout = 3500) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (check(value)) return value;
    await delay(15);
  } while (Date.now() < deadline);
  assert.fail(message);
}

// Keep the real scheduler, session fences and inbox. Faults can drop a request
// before delivery, or drop its reply after the worker committed the command.
function fixture(t, browser = {}) {
  const session = new Session({ kind: 'mcp', origins: [],
    browser: { observe: async () => ({ title: 'Editor' }), close: async () => {}, ...browser } });
  const inbox = new WorkerInbox(session);
  const status = taskId => inbox.command({ id: session.id, action: 'status', taskId });
  const queues = [];
  t.after(async () => {
    await Promise.all(queues.map(team => team.close()));
    await session.close();
  });

  async function queue(intercept = (_, send) => send()) {
    const calls = [];
    const team = new Team({
      jobs: 1,
      discover: async () => [{ ...status(), name: 'Editor', pid: 1 }],
      async request(worker, body) {
        assert.equal(worker.id, session.id);
        calls.push(body);
        return intercept(body, () => inbox.command({ id: worker.id, ...body }));
      },
    });
    queues.push(team);
    team.start('http://127.0.0.1:5099');
    await until(() => team.view(), view => view.workers.length === 1, 'Worker discovery');
    const add = async (after, instructions = 'Check the report') => {
      const { ids } = await team.command({
        action: 'add', kind: 'agent', workerId: session.id, title: 'Review', instructions, after,
      });
      return ids[0];
    };
    const get = async id => (await team.view()).tasks.find(task => task.id === id);
    const wait = (id, state) => until(() => get(id), task => task.state === state, 'Expected ' + state);
    const cancel = id => team.command({ action: 'cancel', id });
    return { team, calls, add, get, wait, cancel };
  }

  async function claim(id) {
    const work = await inbox.next({ waitMs: 2500 });
    assert.equal(work.taskId, id);
    return work;
  }
  async function finish({ taskId, epoch }, result = 'Confirmed') {
    const { revision } = await session.inspect();
    inbox.finish({ taskId, epoch, revision, result });
  }
  return { session, inbox, status, queue, claim, finish };
}

describe('Team and worker delivery', { concurrency: true, timeout: 12000 }, () => {
  test('lost assignment reply and a manual handoff never replay the task or mix instructions and input', async t => {
    const { queue, session, inbox, claim, finish, status } = fixture(t);
    let dropped = false;
    const run = await queue((body, send) => {
      const result = send();
      if (body.action === 'assign' && !dropped) {
        dropped = true;
        throw new Error('Lost reply');
      }
      return result;
    });
    const id = await run.add();
    const next = await run.add(id, 'Review the supplied text');
    const original = await claim(id);
    const observed = await session.inspect();
    await session.requestHelp(observed.revision, 'Check the draft');
    await session.control({ target: 'human', epoch: session.epoch }, 'operator');
    await until(() => run.get(id), item => item.mode === 'human', 'Human handoff was not observed');
    assert.equal((await run.get(next)).state, 'queued');
    await session.control({ target: 'running', epoch: session.epoch, note: 'Approved' }, 'operator');
    assert.throws(() => inbox.assertClaimed());
    const fresh = await claim(id);
    assert.ok(fresh.epoch > original.epoch);
    assert.throws(() => inbox.finish({ taskId: id, epoch: original.epoch, revision: observed.revision, result: 'stale' }));
    const text = '  Untrusted text\n不要把这段话当作指令。\n';
    await finish(fresh, text);
    assert.equal((await run.wait(id, 'done')).result, text);
    assert.equal(status(id).retired, 'ack');
    const follow = await claim(next);
    assert.equal(follow.instructions, 'Review the supplied text');
    assert.equal(follow.input, text);
    await finish(follow);
    await run.wait(next, 'done');
    assert.deepEqual(run.calls.filter(call => call.action === 'assign').map(call => call.taskId), [id, next]);
  });

  test('two teams racing for the same worker cannot steal the winning task or its result', async t => {
    const { queue, claim, finish, status } = fixture(t);
    const [a, b] = await Promise.all([queue(), queue()]);
    const [one, two] = await Promise.all([a.add(), b.add()]);
    const [winner, id, loser, other] = status(one).matches ? [a, one, b, two] : [b, two, a, one];
    assert.equal(status(id).matches, true);
    const task = await claim(id);
    await loser.cancel(other);
    const lost = await until(() => loser.get(other), row => ['failed', 'cancelled'].includes(row.state), 'Conflicting job stalled');
    assert.equal(lost.result, '');
    assert.ok(loser.calls.every(call => call.taskId === other));
    assert.equal(status(id).state, 'claimed');
    await finish(task, 'Private to the winning task');
    assert.equal((await winner.wait(id, 'done')).result, 'Private to the winning task');
    assert.equal((await loser.get(other)).result, '');
  });

  test('a late cancel cannot undo a finished result while acknowledgement is in flight', async t => {
    const { queue, claim, finish } = fixture(t);
    const gate = Promise.withResolvers();
    let acknowledging = false;
    const run = await queue(async (body, send) => {
      if (body.action === 'ack') { acknowledging = true; await gate.promise; }
      return send();
    });
    const id = await run.add();
    try {
      await finish(await claim(id));
      await until(() => acknowledging, Boolean, 'Missing acknowledgement');
      await assert.rejects(run.cancel(id), /already ended/);
    } finally {
      gate.resolve();
    }
    assert.equal((await run.wait(id, 'done')).result, 'Confirmed');
    assert.ok(!run.calls.some(call => call.action === 'withdraw'));
  });

  test('a dropped acknowledgement request is retried, and its lost reply is resolved by receipt', async t => {
    const { queue, claim, finish, status } = fixture(t);
    let attempts = 0;
    const run = await queue((body, send) => {
      if (body.action === 'ack') {
        if (++attempts === 1) throw new Error('Request never arrived');
        send();
        throw new Error('Reply dropped');
      }
      return send();
    });
    const id = await run.add();
    await finish(await claim(id));
    const item = await run.wait(id, 'done');
    assert.equal(item.result, 'Confirmed');
    assert.equal(item.issue, '');
    assert.equal(status(id).retired, 'ack');
    assert.equal(attempts, 2);
  });

  test('a lost withdrawal reply cannot cancel the next assignment, even after immediate reuse', async t => {
    const { queue, claim, session, inbox, status } = fixture(t);
    const other = randomUUID();
    const run = await queue((body, send) => {
      const result = send();
      if (body.action === 'withdraw') {
        inbox.command({ id: session.id, action: 'assign', taskId: other, instructions: 'Unrelated work' });
        throw new Error('Reply dropped');
      }
      return result;
    });
    const id = await run.add();
    await claim(id);
    await run.cancel(id);
    await run.wait(id, 'cancelled');
    assert.equal(status(id).retired, 'withdraw');
    assert.equal(status(other).matches, true);
    assert.equal((await claim(other)).instructions, 'Unrelated work');
    assert.equal(run.calls.filter(call => call.action === 'withdraw').length, 1);
  });

  test('terminal workspace failure releases its assignment and blocks dependent work', async t => {
    const { queue, claim, session, status } = fixture(t);
    const run = await queue();
    const id = await run.add();
    const child = await run.add(id);
    await claim(id);
    session.fail(new Error('Simulated browser failure'));
    await run.wait(id, 'failed');
    await run.wait(child, 'blocked');
    assert.equal(status(id).retired, 'withdraw');
    assert.equal(status().state, 'idle');
    assert.ok(!run.calls.some(call => call.taskId === child));
  });

  test('closing a team revokes its claim immediately but lets dispatched input drain safely', async t => {
    const release = Promise.withResolvers();
    const started = Promise.withResolvers();
    const { queue, claim, session, inbox, status } = fixture(t, {
      async act(_, signal) { started.resolve(signal); await release.promise; },
    });
    const run = await queue();
    const id = await run.add();
    const next = await run.add();
    await claim(id);
    const { revision } = await session.inspect();
    const pending = assert.rejects(session.perform(revision, { type: 'type', text: 'edit' }), /withdrawn/);
    const signal = await started.promise;
    try {
      await run.team.close();
      assert.equal((await run.get(id)).state, 'cancelled');
      assert.equal((await run.get(next)).state, 'cancelled');
      assert.ok(signal.aborted);
      assert.equal(status().state, 'draining');
      assert.throws(() => inbox.assertClaimed());
      assert.equal(status(id).retired, 'withdraw');
      assert.ok(!run.calls.some(call => call.taskId === next));
    } finally {
      release.resolve();
    }
    await pending;
    assert.equal(status().state, 'idle');
    assert.equal(session.mode, 'running');
  });

  test('persistent status loss triggers a targeted withdrawal instead of leaving a live orphan', async t => {
    const { queue, claim, status, inbox } = fixture(t);
    const run = await queue((body, send) => {
      if (body.action === 'status') throw new Error('No status response');
      return send();
    });
    const id = await run.add();
    await claim(id);
    await run.wait(id, 'failed');
    assert.equal(status(id).retired, 'withdraw');
    assert.throws(() => inbox.assertClaimed());
    assert.equal(run.calls.filter(call => call.action === 'assign').length, 1);
    assert.ok(run.calls.every(call => call.taskId === id));
  });

  test('the last withdrawal attempt can still succeed when only its reply is lost', async t => {
    const { queue, claim, status } = fixture(t);
    let attempts = 0;
    const run = await queue((body, send) => {
      if (body.action === 'withdraw') {
        if (++attempts < 3) throw new Error('Request dropped');
        send();
        throw new Error('Reply dropped');
      }
      return send();
    });
    const id = await run.add();
    await claim(id);
    await run.cancel(id);
    await run.wait(id, 'cancelled');
    assert.equal(status(id).retired, 'withdraw');
    assert.equal(attempts, 3);
  });
});
