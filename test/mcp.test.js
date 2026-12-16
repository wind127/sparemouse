import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// This function runs in a child process. Keep browser behavior deterministic so
// the tests exercise the actual stdio protocol without a Chrome installation.
function mockSession() {
  let mode = 'running';
  let revision = 1;
  let reason = '';
  let tree = 'button "Continue" [ref=e12]';
  function check(value) {
    if (mode !== 'running') throw new Error('Human in control');
    if (value !== revision) throw new Error('Stale snapshot');
  }
  return {
    status() {
      return { mode, origins: ['https://demo.test'], note: 'Ready', reason, token: 'private' };
    },
    async inspect() {
      check(revision);
      return { revision, tree, url: 'https://demo.test/', title: 'Example', note: 'Ready', token: 'private' };
    },
    async picture(value) {
      check(value);
      return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    },
    async perform(value, action, signal) {
      check(value);
      revision++;
      if (action.type === 'click' && action.ref === 'e88') {
        console.error('waiting for click');
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        console.error('click cancelled');
        signal.throwIfAborted();
      }
      tree = JSON.stringify(action);
      if (action.type === 'press' && action.key === 'Enter') throw new Error('Page detached');
      if (action.type === 'click' && action.ref === 'e99') mode = 'human';
    },
    async requestHelp(value, message) {
      check(value);
      mode = 'paused';
      reason = message;
    },
  };
}

async function start(t) {
  const moduleUrl = new URL('../src/mcp.js', import.meta.url).href;
  const source = `
    import { serveMcp } from ${JSON.stringify(moduleUrl)};
    await serveMcp((${mockSession})(), () => console.error('workspace closed'));
  `;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--input-type=module', '--eval', source],
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk; });
  const client = new Client({ name: 'sparemouse-test', version: '1.0.0' });
  const errors = [];
  client.onerror = error => errors.push(error.message);
  t.after(async () => {
    await client.close();
    assert.deepEqual(errors, [], 'Only MCP messages belong on stdout');
    assert.equal(stderr.match(/workspace closed/g)?.length, 1, stderr);
  });
  await client.connect(transport);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  async function read(name, args) {
    const result = await call(name, args);
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  return { client, call, read, stderr: transport.stderr };
}

test('stdio advertises five tools and exposes only public workspace fields', async t => {
  const { client, call, read } = await start(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'browser_inspect', 'browser_picture', 'browser_request_help', 'browser_status', 'browser_step',
  ]);
  assert.deepEqual(await read('browser_status'), {
    mode: 'running', origins: ['https://demo.test'], note: 'Ready', reason: '',
  });
  assert.deepEqual(await read('browser_inspect'), {
    revision: 1, tree: 'button "Continue" [ref=e12]', url: 'https://demo.test/', title: 'Example', note: 'Ready',
  });
  const picture = await call('browser_picture', { revision: 1 });
  assert.deepEqual(picture.content, [{ type: 'image', data: '/9j/2Q==', mimeType: 'image/jpeg' }]);
});

test('each step forwards one typed action and replaces the revision', async t => {
  const { read, call } = await start(t);
  let { revision } = await read('browser_inspect');
  for (const action of [
    { type: 'goto', url: 'https://demo.test:443/a?b=1' },
    { type: 'click', ref: 'e12' },
    { type: 'fill', ref: 'f1e2', text: 'Hello 世界' },
    { type: 'press', key: 'Shift+Tab' },
    { type: 'scroll', deltaY: -1024 },
    { type: 'move', x: 0, y: 0 },
    { type: 'point', x: 959, y: 639 },
    { type: 'type', text: 'ok' },
  ]) {
    const { applied, snapshot } = await read('browser_step', { revision, action });
    assert.equal(applied, true);
    assert.equal(snapshot.revision, revision + 1);
    assert.deepEqual(JSON.parse(snapshot.tree), action);
    revision = snapshot.revision;
  }
  const stale = await call('browser_step', { revision: 1, action: { type: 'click', ref: 'e12' } });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /Stale snapshot/);
  assert.equal((await call('browser_picture', { revision: 1 })).isError, true);
});

test('invalid inputs, credentials in URLs and unlisted origins never reach perform', async t => {
  const { call, read } = await start(t);
  for (const action of [
    { type: 'eval', script: '1+1' },
    { type: 'click', ref: 'a[href]' },
    { type: 'fill', ref: 'e1', text: 'ok', extra: true },
    { type: 'press', key: 'Alt+F4' },
    { type: 'move', x: 960, y: 0 },
    { type: 'point', x: 5, y: -1 },
    { type: 'scroll', deltaY: 4097 },
    { type: 'type', text: 'x'.repeat(16385) },
    ...['/path', 'javascript:void(0)', 'file:///path', 'http://demo.test/', 'https://demo.test:444/',
      'https://user:pass@demo.test/', 'https://demo.test.example.org/'].map(url => ({ type: 'goto', url })),
  ]) {
    const result = await call('browser_step', { revision: 1, action });
    assert.equal(result.isError, true);
  }
  assert.equal((await call('browser_request_help', { revision: 1, reason: '  ' })).isError, true);
  assert.equal((await read('browser_inspect')).revision, 1);
});

test('help pauses immediately and keeps only status available', async t => {
  const { call, read } = await start(t);
  const reason = 'Please finish sign-in in the viewer.';
  assert.deepEqual(await read('browser_request_help', { revision: 1, reason }), { requested: true });
  const state = await read('browser_status');
  assert.equal(state.mode, 'paused');
  assert.equal(state.reason, reason);
  assert.equal((await call('browser_inspect')).isError, true);
  assert.equal((await call('browser_picture', { revision: 1 })).isError, true);
  assert.equal((await call('browser_step', { revision: 1, action: { type: 'click', ref: 'e12' } })).isError, true);
});

test('an uncertain action and a completed action with a lost snapshot are distinct', async t => {
  const { call, read } = await start(t);
  const uncertain = await call('browser_step', { revision: 1, action: { type: 'press', key: 'Enter' } });
  assert.equal(uncertain.isError, true);
  assert.equal(JSON.parse(uncertain.content[0].text).applied, null);
  const { revision } = await read('browser_inspect');
  const applied = await read('browser_step', { revision, action: { type: 'click', ref: 'e99' } });
  assert.deepEqual(applied, { applied: true, snapshot: null, observationError: 'Human in control' });
  assert.equal((await read('browser_status')).mode, 'human');
});

test('SDK cancellation stops one pending step and the same client can continue', async t => {
  const { client, stderr, call, read } = await start(t);
  const controller = new AbortController();
  const args = { revision: 1, action: { type: 'click', ref: 'e88' } };
  const marker = () => once(stderr, 'data', { signal: AbortSignal.timeout(5000) });
  const started = marker();
  const pending = client.callTool({ name: 'browser_step', arguments: args }, undefined, { signal: controller.signal });
  assert.match(String(await started), /waiting for click/);
  const stopped = marker();
  controller.abort(new Error('Stop this step'));
  await assert.rejects(pending, /Stop this step/);
  assert.match(String(await stopped), /click cancelled/);
  assert.equal((await call('browser_step', args)).isError, true);
  const fresh = await read('browser_inspect');
  assert.match(fresh.tree, /Continue/);
  const result = await read('browser_step', { revision: fresh.revision, action: { type: 'click', ref: 'e12' } });
  assert.equal(result.applied, true);
});
