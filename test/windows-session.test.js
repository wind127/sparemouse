import assert from 'node:assert/strict';
import test from 'node:test';
import { startDesk } from '../src/server.js';
import { nativeFixture } from './windows-fixture.js';

async function setup(t) {
  const fake = nativeFixture();
  const service = await startDesk({ kind: 'mcp', windows: true, openWindows: fake.open });
  t.after(service.close);
  const { desk } = service;
  const session = desk.session;
  const command = (cmd, args = {}, owner = 'first') =>
    desk.command({ id: session.id, epoch: session.epoch, command: cmd, ...args }, owner);
  const approve = () => command('authorize', { key: 'secret-choice', write: true, screen: true });
  const view = () => desk.view('first');
  return { fake, session, command, approve, view, service };
}

const fill = { type: 'fill', text: 'Hi', ref: 'w1' };

test('revocation clears handback content, and discards late window choices', async t => {
  const { session, command, approve } = await setup(t);
  await approve();
  await command('control', { target: 'human' });
  await command('control', { target: 'running', note: 'private note' });
  await command('revoke');
  assert.equal(session.status().note, '');
  const late = Promise.withResolvers();
  const service = await startDesk({ kind: 'mcp', windows: true,
    openWindows: async options => ({ ...await nativeFixture().open(options), list: () => late.promise }) });
  t.after(service.close);
  const other = service.desk.session;
  const pending = other.windowCommand({ command: 'windows', epoch: 0 });
  await new Promise(resolve => setImmediate(resolve));
  await other.windowCommand({ command: 'revoke', epoch: 0 });
  late.resolve([{ title: 'private' }]);
  await assert.rejects(pending, /changed/);
});

test('Windows starts paused and approval is private, single-use and scoped to one window', async t => {
  const { session, command, approve, view, fake } = await setup(t);
  assert.equal(session.mode, 'paused');
  assert.equal(session.windows, true);
  await assert.rejects(session.inspect());
  await assert.rejects(command('control', { target: 'running' }));
  await assert.rejects(command('authorize', { key: 'bad', write: true, screen: false }));
  await assert.rejects(command('authorize', { key: 'secret-choice', write: 'true', screen: false }));
  const { choices } = await command('windows');
  assert.equal(choices.length, 1);
  await approve();
  assert.equal(fake.paused, false);
  await assert.rejects(approve());
  await assert.rejects(command('windows'));
  assert.equal(view().windows.target.app, 'Editor');
  assert.equal(session.mode, 'running');
  assert.doesNotMatch(JSON.stringify(session.status()), /secret-choice|Draft|77/);
  const snap = await session.inspect();
  assert.equal(view().windows.snapshot.title, 'Draft');
  assert.equal((await session.picture(snap.revision)).mimeType, 'image/png');
  await assert.rejects(session.perform(snap.revision, { type: 'point', x: 40, y: 60 }));
  assert.equal(fake.calls.length, 0);
  await command('revoke');
  assert.equal(fake.closed, true);
  assert.equal(view().windows.snapshot, undefined);
  await assert.rejects(session.inspect());
  await assert.rejects(approve());
});

test('a takeover drains writes, invalidates stale references and never forwards viewer input', async t => {
  const { fake, session, approve, view, command } = await setup(t);
  await approve();
  const snap = await session.inspect();
  const step = Promise.withResolvers();
  fake.pending = step.promise;
  const writing = session.perform(snap.revision, fill);
  await new Promise(resolve => setImmediate(resolve));
  const human = command('control', { target: 'human' });
  assert.equal(session.mode, 'switching');
  assert.equal(fake.paused, true);
  assert.equal(view().windows.snapshot, undefined);
  step.resolve();
  await assert.rejects(writing, /changed/i);
  await human;
  assert.equal(session.mode, 'human');
  await assert.rejects(session.inspect());
  await assert.rejects(session.picture(snap.revision));
  await assert.rejects(command('input', { action: fill }));
  await assert.rejects(command('control', { target: 'running' }, 'second'));
  fake.blocked = true;
  await assert.rejects(command('control', { target: 'running' }));
  assert.notEqual(session.mode, 'running');
  fake.blocked = false;
  await command('control', { target: 'running', note: 'I edited this.' });
  await assert.rejects(session.perform(snap.revision, fill));
  assert.equal((await session.inspect()).note, 'I edited this.');
  assert.deepEqual(fake.calls, [fill]);
});

test('unknown outcomes and ordinary refusals require review, uncertain delivery permits readback', async t => {
  const { fake, session, approve, command } = await setup(t);
  await approve();
  for (const effect of ['partial', 'suspected_noop', 'unverifiable']) {
    fake.effect = effect;
    const snap = await session.inspect();
    assert.equal((await session.perform(snap.revision, fill)).effect, effect);
    assert.equal(session.mode, 'running');
  }
  await command('control', { target: 'paused' });
  for (const effect of ['unknown', 'refused']) {
    await command('control', { target: 'running' });
    fake.effect = effect;
    const snap = await session.inspect();
    const result = await session.perform(snap.revision, fill);
    assert.equal(result.effect, effect);
    assert.equal(session.mode, 'paused');
    await assert.rejects(session.inspect());
  }
  assert.equal(fake.calls.length, 5);
});

test('unsupported Windows mode combinations never start an application', async () => {
  for (const extra of [{ kind: 'demo' }, { desktop: true }, { worker: true }, { pages: ['https://example.com'] }]) {
    await assert.rejects(startDesk({ kind: 'mcp', windows: true, ...extra }), /Windows/);
  }
});

test('a controls-only approval withholds images even if the native adapter supplies one', async t => {
  const { session, command, view } = await setup(t);
  await command('authorize', { key: 'secret-choice', write: false, screen: false });
  const snap = await session.inspect();
  assert.equal(snap.image, undefined);
  assert.equal(view().windows.snapshot.image, undefined);
  await assert.rejects(session.picture(snap.revision));
  await assert.rejects(session.perform(snap.revision, fill));
});

test('the board receives only the opted-in image, with no controls or stale preview after handoff', async t => {
  const { service, session, command, approve } = await setup(t);
  const { origin, hash } = new URL(service.url);
  const preview = async () => {
    const res = await fetch(origin + '/preview', { headers: { Authorization: 'Bearer ' + hash.slice(1),
      'X-Viewer': 'sparemouse-board' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.doesNotMatch(JSON.stringify(body), /secret-choice|Draft|controls|windowId/);
    return body;
  };
  assert.equal((await fetch(origin + '/preview')).status, 401);
  assert.equal((await preview()).image, '');
  await approve();
  const first = await session.inspect();
  const visible = await preview();
  assert.equal(visible.site, 'Editor');
  assert.equal(visible.image, first.image.data);
  assert.equal(visible.mimeType, 'image/png');
  for (const target of ['paused', 'human', 'running']) {
    await command('control', { target });
    assert.equal((await preview()).image, '');
  }
  await session.inspect();
  await command('revoke');
  const closed = await preview();
  assert.equal(closed.image, '');
  assert.equal(closed.site, '');
});
