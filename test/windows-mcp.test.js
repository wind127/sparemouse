import assert from 'node:assert/strict';
import test from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { nativeFixture } from './windows-fixture.js';

// Also runnable from an unpacked npm archive after installing both dependency
// sets. No app enumeration, authorization, capture or input in this test.
test('native CLI connections confirm their actual worker mode before any grant', {
  skip: process.platform !== 'win32' || !existsSync('windows/node_modules/@trycua/cua-driver/package.json'),
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-native-'));
  t.after(() => rmdir(dir));
  const clients = [];
  try {
    for (const args of [
      ['--windows'],
      ['--name', 'Windows-Direct', '--mode', 'direct', '--windows'],
    ]) {
      const client = new Client({ name: 'windows-startup', version: '1.0' });
      clients.push(client);
      await client.connect(new StdioClientTransport({ command: process.execPath,
        args: ['bin/sparemouse.js', 'mcp', ...args], env: { SPAREMOUSE_RUNTIME_DIR: dir }, stderr: 'pipe' }));
      const response = await client.callTool({ name: 'windows_status', arguments: {} });
      const status = JSON.parse(response.content[0].text);
      assert.equal(status.mode, 'paused');
      assert.equal(status.windowsMode, 'direct');
      assert.equal(status.delivery, 'background');
      assert.ok((await client.callTool({ name: 'windows_inspect', arguments: {} })).isError);
    }
  } finally { await Promise.all(clients.map(client => client.close())); }
});

test('CLI exposes an explicit Windows mode with no foreground, launch, worker or browser switches', async () => {
  const run = args => promisify(execFile)(process.execPath, ['bin/sparemouse.js', ...args], { windowsHide: true, timeout: 6000 });
  assert.match((await run(['--help'])).stdout, /mcp --windows/);
  for (const extra of ['--worker', '--desktop', '--windows', '--foreground', '--allow-foreground',
    '--launch calc.exe', '--open', '--allow https://example.com']) {
    await assert.rejects(run(['mcp', '--windows', ...extra.split(' ')]), error => error.code === 1, extra);
  }
  if (process.platform !== 'win32') await assert.rejects(run(['mcp', '--windows']), /requires Windows/);
});

test('agent cannot select windows, activate or use coordinates, or inspect during human control', async t => {
  const source = `
    import { serveMcp } from ${JSON.stringify(new URL('../src/mcp.js', import.meta.url).href)};
    import { Session } from ${JSON.stringify(new URL('../src/session.js', import.meta.url).href)};
    const fake = (${nativeFixture})();
    const session = new Session({kind:'mcp', browser: await fake.open({}), windows:true, origins:[]});
    await session.windowCommand({command:'authorize', key:'secret-choice', epoch:0, write:true, screen:true});
    fake.effect = 'unverifiable';
    await serveMcp(session, () => session.close());
  `;
  const client = new Client({ name: 'windows-test', version: '1.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['--input-type=module', '--eval', source], stderr: 'pipe',
  }));
  const names = (await client.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['windows_inspect', 'windows_picture', 'windows_request_help', 'windows_status', 'windows_step']);
  const call = async (name, args = {}, fail = false) => {
    const result = await client.callTool({ name: 'windows_' + name, arguments: args });
    assert.equal(Boolean(result.isError), fail, result.content[0].text);
    assert.doesNotMatch(JSON.stringify(result), /secret-choice|element_token|viewerLink/);
    if (fail) return;
    return result.content[0].type === 'image' ? result.content[0] : JSON.parse(result.content[0].text);
  };
  const status = await call('status');
  assert.equal(status.backend, 'windows');
  assert.equal(status.windowsMode, 'direct');
  assert.equal(status.delivery, 'background');
  const first = await call('inspect');
  assert.equal(first.image, undefined, 'pixel data is opt-in per client call');
  const { revision } = first;
  assert.equal((await call('picture', { revision })).mimeType, 'image/png');
  const fill = { type: 'fill', ref: 'w1', text: '中文' };
  for (const action of [{ ...fill, foreground: true }, { ...fill, pid: 45 }, { type: 'type', text: 'Oops' },
    { ...fill, window_id: 1 }, { ...fill, delivery_mode: 'foreground' }, { type: 'point', x: 1, y: 1 },
    { type: 'press', key: 'Alt+Tab' }, { type: 'launch' }, { type: 'click', ref: 's123:1' }]) {
    await call('step', { action, revision }, true);
  }
  const step = await call('step', { action: fill, revision });
  assert.equal(step.effect, 'unverifiable');
  assert.equal(step.applied, null);
  assert.notEqual(step.snapshot.revision, revision);
  assert.match(step.next, /check/i);
  await call('step', { action: fill, revision }, true);
  const next = step.snapshot.revision;
  await call('request_help', { revision: next, reason: 'Check this field' });
  assert.equal((await call('status')).mode, 'paused');
  await call('inspect', {}, true);
  await call('picture', { revision: next }, true);
  await call('step', { action: fill, revision: next }, true);
});
