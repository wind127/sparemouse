import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createDesktop } from '../src/desktop.js';

const endpoint = 'unix:///var/run/docker.sock';
const frame = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const app = { title: 'Notes.txt', tree: 'Notes 记录 [ref=e1]' };

// Exercise the actual pipe protocol without requiring Docker on the test host.
function fakeDocker(t, options = {}) {
  const commands = [], actions = [];
  let worker;
  t.mock.method(childProcess, 'spawn', (program, args, spawnOptions) => {
    assert.equal(program, 'docker');
    assert.equal(spawnOptions.shell, false);
    assert.equal(spawnOptions.windowsHide, true);
    commands.push(args);
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null,
      kill() { this.exit(137); },
      exit(code) {
        if (this.exitCode !== null) return;
        this.exitCode = code;
        this.emit('close', code);
      },
    });
    if (args[0] === 'context' || args[2] === 'container') {
      queueMicrotask(() => {
        if (options.absent) return proc.emit('error', Object.assign(new Error(), { code: 'ENOENT' }));
        proc.stdout.end((args[0] === 'context' ? options.host ?? endpoint : options.owned ?? '') + '\n');
        proc.exit(0);
      });
      return proc;
    }
    worker = proc;
    if (options.failure) {
      queueMicrotask(() => {
        proc.stderr.write(options.failure);
        proc.exit(125);
      });
    }
    proc.stdin.on('finish', () => proc.exit(0));
    proc.stdin.on('data', bytes => {
      if (options.failure) return;
      const { id, action } = JSON.parse(bytes.toString());
      assert.equal(id, actions.length + 1);
      actions.push(action);
      const send = message => {
        const data = Buffer.from(JSON.stringify({ id, ...message }) + '\n');
        const split = Math.max(1, data.indexOf('记') + 1);
        proc.stdout.write(data.subarray(0, split));
        proc.stdout.write(data.subarray(split));
      };
      if (options.respond?.(action, send)) return;
      if (action.type === 'observe') return send({ result: app });
      if (action.type === 'frame') return send({ result: frame.toString('base64') });
      if (action.type === 'notes') return send({ result: '笔记\nExample' });
      send({ result: null });
    });
    return proc;
  });
  return { actions, commands, get worker() { return worker; } };
}

test('desktop pins the local daemon, enforces the fixed sandbox and exchanges UTF-8 NDJSON', async t => {
  const fake = fakeDocker(t);
  const pointers = [], urls = [];
  const desk = await createDesktop({ onPointer: p => pointers.push(p), onLocation: url => urls.push(url) });
  t.after(desk.close);
  const [context, run] = fake.commands;
  assert.deepEqual(context, ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  const name = run[run.indexOf('--name') + 1];
  assert.match(name, /^sparemouse-[0-9a-f-]{36}$/);
  assert.deepEqual(run, [
    '--host', endpoint, 'run', '--rm', '--init', '-i', '--pull=never', '--name', name,
    '--label', 'io.sparemouse.session=' + name.slice('sparemouse-'.length), '--log-driver=none',
    '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--pids-limit=256', '--memory=1g', '--cpus=2', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777',
    '--shm-size=128m', '--user', '10001:10001', 'sparemouse-desktop:0.2.0',
  ]);
  assert.equal(desk.name, 'Linux desktop');
  assert.deepEqual(urls, ['desktop://linux/']);
  assert.deepEqual(await desk.observe(), { ...app, url: urls[0] });
  assert.deepEqual(await desk.screenshot(), frame);
  const actions = [
    { type: 'click', ref: 'e2' }, { type: 'move', x: 959, y: 639 }, { type: 'point', x: 0, y: 0 },
    { type: 'type', text: '第一行\nSecond line\n{"type":"notes"}' },
    { type: 'press', key: 'ControlOrMeta+S' }, { type: 'press', key: 'Alt+Tab' },
  ];
  for (const action of actions) await desk.act(action);
  await desk.input({ type: 'scroll', deltaY: -120 });
  assert.deepEqual(fake.actions.slice(3), [...actions, { type: 'scroll', x: 480, y: 320, deltaY: -120 }]);
  assert.deepEqual(pointers, [
    { x: 959, y: 639, click: false }, { x: 0, y: 0, click: true }, { x: 480, y: 320, click: false },
  ]);
  assert.equal(await desk.notes(), '笔记\nExample');
  await Promise.all([desk.close(), desk.close()]);
  assert.equal(fake.worker.exitCode, 0);
  assert.equal(fake.commands.length, 2);
  await assert.rejects(desk.observe(), /closed/);
});

test('the operator file and unsupported actions are inaccessible via either input route', async t => {
  const fake = fakeDocker(t, {
    host: 'npipe:////./pipe/dockerDesktopLinuxEngine',
    respond(action, send) {
      if (action.type !== 'notes') return false;
      send({ result: '文'.repeat(350000) });
      return true;
    },
  });
  const desk = await createDesktop();
  t.after(desk.close);
  for (const action of [
    { type: 'notes' }, { type: 'observe' }, { type: 'frame' }, { type: 'goto' }, { type: 'fill' },
    { type: 'click', ref: 'e4' }, { type: 'click', ref: 'e1', command: 'notes' },
    { type: 'move', x: 1.5, y: 0 }, { type: 'point', x: 960, y: 1 }, { type: 'scroll', deltaY: 4097 },
    { type: 'press', key: 'Alt+F4' }, { type: 'type', text: 'x'.repeat(16385) },
  ]) {
    await assert.rejects(desk.act(action), /Unsupported/);
    await assert.rejects(desk.input(action), /Unsupported/);
  }
  assert.deepEqual(fake.actions, [{ type: 'observe' }]);
  await assert.rejects(desk.notes(), /1 MiB/);
});

test('abort waits for dispatched input to finish and skips undelivered work', async t => {
  const started = Promise.withResolvers();
  const fake = fakeDocker(t, {
    respond(action, send) {
      if (action.type !== 'type') return false;
      started.resolve(send);
      return true;
    },
  });
  const desk = await createDesktop();
  t.after(desk.close);
  const controller = new AbortController();
  const first = desk.act({ type: 'type', text: 'already sent' }, controller.signal);
  const reply = await started.promise;
  const next = desk.act({ type: 'press', key: 'Enter' }, controller.signal);
  controller.abort();
  let finished = false;
  const rejected = Promise.all([assert.rejects(first, /abort/i), assert.rejects(next, /abort/i)]).then(() => { finished = true; });
  await setImmediate();
  assert.equal(finished, false);
  reply({ result: null });
  await rejected;
  await desk.observe();
  assert.deepEqual(fake.actions.map(a => a.type), ['observe', 'type', 'observe']);
});

test('frame polling keeps one request outstanding and skips unchanged JPEGs', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const frames = [], replies = [];
  fakeDocker(t, {
    respond(action, send) {
      if (action.type !== 'frame') return false;
      replies.push(send);
      return true;
    },
  });
  const desk = await createDesktop({ onFrame: value => frames.push(value) });
  t.after(desk.close);
  t.mock.timers.tick(250);
  await setImmediate();
  t.mock.timers.tick(1500);
  await setImmediate();
  assert.equal(replies.length, 1);
  const changed = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
  for (const image of [frame, frame, changed]) {
    replies.shift()({ result: image.toString('base64') });
    await setImmediate();
    t.mock.timers.tick(250);
    await setImmediate();
  }
  assert.deepEqual(frames, [frame, changed]);
});

test('missing Docker, absent image and non-local endpoints fail before a workspace opens', async t => {
  for (const [options, expected] of [
    [{ absent: true }, /Docker CLI not found/],
    [{ failure: 'Error response from daemon: No such image: sparemouse-desktop:0.2.0' }, /Local image .* missing/],
    [{ failure: 'Cannot connect to the Docker daemon' }, /daemon access/],
    [{ host: 'tcp://example.test:2376' }, /local Docker context/],
    [{ host: 'ssh://example.test' }, /local Docker context/],
    [{ host: 'npipe:////example/pipe/docker_engine' }, /local Docker context/],
  ]) {
    const fake = fakeDocker(t, options);
    await assert.rejects(createDesktop(), expected);
    if (options.host) assert.equal(fake.commands.length, 1);
    t.mock.restoreAll();
  }
});

test('a lost worker fails the active call and cleans up only its own verified container', async t => {
  const owned = 'a'.repeat(64);
  const fake = fakeDocker(t, { owned, respond(action) {
    if (action.type !== 'frame') return false;
    fake.worker.exit(137);
    return true;
  } });
  const crashes = [];
  const desk = await createDesktop({ onCrash: error => crashes.push(error) });
  await assert.rejects(desk.screenshot(), /worker exited/);
  await desk.close();
  assert.equal(crashes.length, 1);
  const [, run, lookup, removal] = fake.commands;
  assert.ok(lookup.includes('label=' + run[run.indexOf('--label') + 1]));
  assert.ok(lookup.includes('name=^/' + run[run.indexOf('--name') + 1] + '$'));
  assert.deepEqual(removal, ['--host', endpoint, 'container', 'rm', '-f', owned]);
});

test('a timed-out action closes the channel instead of releasing it for another action', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fakeDocker(t, { respond: action => action.type === 'press' });
  const desk = await createDesktop();
  const request = desk.act({ type: 'press', key: 'Enter' });
  await setImmediate();
  t.mock.timers.tick(5001);
  await assert.rejects(request, /timed out/);
  await assert.rejects(desk.observe(), /closed/);
  await desk.close();
  assert.equal(fake.worker.exitCode, 0);
});
