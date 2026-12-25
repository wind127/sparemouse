// Only called for the two fresh Windows fixtures created by windows-live.py
// on a disposable hosted runner. No launch, discovery or test bypass in MCP.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { running } from '../src/discovery.js';

const [kind, id, start] = process.argv.slice(2);
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.SPAREMOUSE_OS_SMOKE, '1');
assert.equal(process.platform, 'win32');
assert.ok(['calc', 'notepad'].includes(kind) && /^\d+$/.test(id));
process.env.SPAREMOUSE_RUNTIME_DIR = await mkdtemp(join(tmpdir(), 'sparemouse-ci-'));
const transport = new StdioClientTransport({
  command: process.execPath, args: ['bin/sparemouse.js', 'mcp', '--windows'],
  env: { SPAREMOUSE_RUNTIME_DIR: process.env.SPAREMOUSE_RUNTIME_DIR }, stderr: 'pipe',
});
const client = new Client({ name: 'windows-smoke', version: '1.0' });

async function call(name, args = {}, refused = false) {
  console.log(Date.now() - Number(start), 'ms', name);
  const result = await client.callTool({ name: 'windows_' + name, arguments: args });
  assert.equal(Boolean(result.isError), refused, refused ? 'Unexpected access' : result.content[0].text);
  if (!refused) return JSON.parse(result.content[0].text);
}

async function step(snapshot, ref, type, text) {
  const result = await call('step', { revision: snapshot.revision, action: { type, ref, text } });
  console.log(kind, type, result.effect);
  assert.ok(['confirmed', 'unverifiable'].includes(result.effect));
  assert.ok(result.snapshot, 'Readback unavailable, do not repeat the action');
  return result.snapshot;
}

async function waitForObserver(expected) {
  try {
    const message = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No independent confirmation of ' + expected)), 5000);
      process.stdin.once('data', data => { clearTimeout(timer); resolve(data.toString().trim()); });
    });
    assert.equal(message, expected);
  } finally { process.stdin.pause(); }
}

async function calculator(snapshot, handback) {
  const number = (snap, n) => snap.controls.some(row =>
    [row.value, row.label].some(s => s && new RegExp('^(?:Display is )?' + n + '[.,]?$').test(s.trim())) && !row.ref);
  // Try the classic control ID or the packaged Calculator's UIA ID.
  const keys = [
    ['7', /^(7|Seven)$/i, '137', 'num7Button'], ['+', /^(\+|Add|Plus)$/i, '93', 'plusButton'],
    ['8', /^(8|Eight)$/i, '138', 'num8Button'], ['=', /^(=|Equals?)$/i, '121', 'equalButton'],
  ];
  for (const [key, label, classic, modern] of keys) {
    const buttons = snapshot.controls.filter(c => c.actions?.includes('click'));
    const button = buttons.find(row => [classic, modern].includes(row.automationId)) || buttons.find(row => label.test(row.label));
    assert.ok(button, 'Missing Calculator button ' + key);
    console.log('Calculator key', key);
    if (key === '7') {
      // Classic Win32 buttons can emit one foreground event on the very first
      // Invoke even when the observer console retains the keyboard. Do not
      // replay that click. The product must pause and require the test operator.
      const result = await client.callTool({ name: 'windows_step', arguments: {
        revision: snapshot.revision, action: { type: 'click', ref: button.ref },
      } });
      await delay(150);
      const status = await call('status');
      if (status.mode === 'paused') {
        const outcome = JSON.parse(result.content[0].text);
        console.log('Guard paused', status.reason, outcome.effect, outcome.error || outcome.observationError || '');
        await call('inspect', {}, true);
        assert.equal(process.env.SPAREMOUSE_INBOX, 'classic', 'Unexpected foreground conflict in packaged Calculator');
        await handback();
        snapshot = await call('inspect');
        assert.ok(number(snapshot, 7), 'First input must have landed exactly once');
        console.log('Guard paused and test operator handed back');
      } else {
        assert.equal(status.mode, 'running');
        assert.ok(!result.isError, result.content[0].text);
        snapshot = JSON.parse(result.content[0].text).snapshot;
        assert.ok(snapshot);
      }
    } else snapshot = await step(snapshot, button.ref, 'click');
    await delay(120);
  }
  const fresh = await call('inspect');
  assert.ok(number(fresh, 15), 'Expected 7 + 8 = 15');
  console.log('Calculator confirmed 7 + 8 = 15 in a fresh observation');
}

function editor(snapshot) {
  const editors = snapshot.controls.filter(c => ['Edit', 'Document'].includes(c.role) &&
    c.actions?.includes('fill') && c.actions.includes('type'));
  assert.equal(editors.length, 1, 'Expected one Notepad document');
  return editors[0];
}

async function notepad(snapshot) {
  await step(snapshot, editor(snapshot).ref, 'type', 'Hello 你好');
  await waitForObserver('TYPED');
  const fresh = await call('inspect');
  const value = 'SpareMouse 后台输入 17 × 23 = 391';
  const readback = await step(fresh, editor(fresh).ref, 'fill', value);
  const field = editor(readback);
  if (field.value) assert.equal(field.value, value);
  console.log('Notepad received one type and one fill. The host checks WM_GETTEXT independently.');
}

try {
  await client.connect(transport);
  assert.equal((await call('status')).mode, 'paused');
  await call('inspect', {}, true);
  // A cold hosted runner can miss the first time-bounded /alive probe. Wait
  // only for discovery, before any authorization. Never retry an input.
  const deadline = Date.now() + 8_000;
  let entries = await running();
  while (!entries.length && Date.now() < deadline) {
    await delay(150);
    entries = await running();
  }
  assert.equal(entries.length, 1, 'Expected one workspace in the private test directory');
  const [entry] = entries;
  assert.equal(entry.pid, transport.pid, 'The workspace must belong to this test process');
  const url = new URL(entry.url);
  const headers = { Authorization: 'Bearer ' + url.hash.slice(1), 'X-Viewer': 'sparemouse-ci-windows', 'Content-Type': 'application/json' };
  let state = await fetch(url.origin + '/state', { headers }).then(res => res.json());
  async function command(command, options = {}) {
    const response = await fetch(url.origin + '/command', {
      method: 'POST', headers, body: JSON.stringify({ id: state.id, epoch: state.epoch, command, ...options }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    state = result.state;
    return result;
  }
  const targets = (await command('windows')).choices.filter(row => row.pid === Number(id) &&
    (process.env.SPAREMOUSE_INBOX === 'classic' || (kind === 'calc' ? row.title === 'Calculator' : row.title.includes('SpareMouse-'))));
  assert.equal(targets.length, 1, 'Expected one eligible background window for ' + kind);
  await command('authorize', { key: targets[0].key, write: true, screen: false });
  const snap = await call('inspect');
  assert.equal(snap.pictureAvailable, false);
  await command('control', { target: 'human' });
  await call('inspect', {}, true);
  await command('control', { target: 'running' });
  await call('picture', { revision: snap.revision }, true);
  const fresh = await call('inspect');
  assert.notEqual(fresh.revision, snap.revision);
  if (kind === 'calc') await calculator(fresh, async () => {
    await waitForObserver('REVIEWED');
    state = await fetch(url.origin + '/state', { headers }).then(res => res.json());
    assert.equal(state.mode, 'paused');
    await command('control', { target: 'running', note: 'Check the first digit without repeating it.' });
  });
  else await notepad(fresh);
  await command('revoke');
  await call('inspect', {}, true);
  console.log(Date.now() - Number(start), 'ms', 'closed');
} finally {
  await client.close();
}
