// The isolated observer supplies only the unique fixture identity and a
// one-shot blank-editor check. Use the real MCP schemas, session and worker.
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startDesk } from '../src/server.js';
import { createWindows } from '../src/windows.js';
import { windowsServer } from '../src/windows-mcp.js';
import manifest from '../windows/package.json' with { type: 'json' };

const poem = '《等风》\n\n一院蝉声暑未消，\n倚门人倦扇轻摇。\n晚风也是贪玩客，\n躲在邻家弄芭蕉。';
const tabs = snapshot => snapshot.controls.filter(c => c.role === 'TabItem');
const one = rows => rows.length === 1 && rows[0];
const addTab = /^(?:(?:Add )?New tab|Add tab|新建标签页|添加标签页|新建选项卡|添加选项卡)(?:\s*\(Ctrl\+[NT]\))?$/i;

export async function trial({ pid, marker, checkBlank, openWindows, wait = delay }) {
  const sdk = { get_window_state: 0, click: 0, type_text: 0, set_value: 0 };
  const result = { sdkVersion: manifest.dependencies['@trycua/cua-driver'],
    sdk, effects: [], pauses: 0, handbacks: 0, failure: 'startup' };
  const onSdkCall = name => { if (Object.hasOwn(sdk, name)) sdk[name]++; };
  const client = new Client({ name: 'notepad-tabs', version: '1.0' });
  let service, server, started;
  async function call(name, args = {}) {
    const response = await client.callTool({ name: 'windows_' + name, arguments: args });
    if (response.isError) {
      if (name === 'step') result.effects.push('unknown');
      throw new Error();
    }
    return JSON.parse(response.content[0].text);
  }
  async function step(snapshot, action) {
    const outcome = await call('step', { revision: snapshot.revision, action });
    result.effects.push(outcome.effect);
    if (!['confirmed', 'unverifiable', 'partial', 'suspected_noop'].includes(outcome.effect)) throw new Error();
    return outcome.snapshot;
  }
  function original(tab) { return tab.label?.includes(marker); }
  function newTabEditor(snapshot) {
    if (!snapshot || snapshot.truncated || snapshot.pictureAvailable) return;
    const items = tabs(snapshot);
    if (items.length !== 2 || one(items.filter(original))?.selected !== false ||
        one(items.filter(tab => !original(tab)))?.selected !== true) return;
    return one(snapshot.controls.filter(c => ['Edit', 'Document'].includes(c.role) &&
      c.ref && c.actions?.includes('type')));
  }
  try {
    service = await startDesk({ kind: 'mcp', windows: true,
      openWindows: options => openWindows({ ...options, onSdkCall }) });
    const { desk } = service;
    const { session } = desk;
    const [transport, peer] = InMemoryTransport.createLinkedPair();
    server = windowsServer(session, value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] }));
    await server.connect(peer);
    await client.connect(transport);
    const status = await call('status');
    result.failure = 'authorization';
    result.windowsMode = status.windowsMode;
    if (status.windowsMode !== 'direct' || status.mode !== 'paused') return result;
    const command = (command, args) => desk.command({ id: session.id, epoch: session.epoch, command, ...args }, 'notepad-operator');
    const target = one((await command('windows')).choices.filter(row => row.pid === pid && row.title.includes(marker)));
    if (!target?.canWrite) return result;
    await command('authorize', { key: target.key, write: true, screen: false });
    let mode = session.mode;
    session.on('change', () => {
      if (mode !== session.mode && session.mode === 'paused') result.pauses++;
      if (mode !== session.mode && session.mode === 'running') result.handbacks++;
      mode = session.mode;
    });
    started = performance.now();
    result.failure = 'initial-tab';
    const first = await call('inspect');
    const initial = tabs(first);
    result.initialTabs = initial.length;
    if (first.truncated || first.pictureAvailable || initial.length !== 1 ||
        !original(initial[0]) || initial[0].selected !== true) return result;
    result.failure = 'new-tab-button';
    const button = one(first.controls.filter(c => c.role === 'Button' && c.actions?.includes('click') &&
      (addTab.test(c.label) || /^(?:AddButton|AddTabButton|NewTabButton)$/i.test(c.automationId))));
    if (!button?.ref) return result;
    result.failure = 'click';
    let snapshot = await step(first, { type: 'click', ref: button.ref });
    result.failure = 'new-tab-selection';
    for (let attempt = 0; !newTabEditor(snapshot) && attempt < 3; attempt++) {
      if ((await call('status')).mode !== 'running') return result;
      await wait(200);
      snapshot = await call('inspect');
    }
    const field = newTabEditor(snapshot);
    if (!field || snapshot.revision === first.revision || sdk.click !== 1) return result;
    result.failure = 'empty-editor';
    if ((field.value != null && field.value !== '') || !(await checkBlank())) return result;
    result.failure = 'type';
    const final = await step(snapshot, { type: 'type', ref: field.ref, text: poem });
    result.failure = 'final-tabs';
    result.finalTabs = final ? tabs(final).length : null;
    if (!newTabEditor(final) || sdk.type_text !== 1 || sdk.set_value || session.mode !== 'running') return result;
    result.failure = null;
  } catch {
    // Keep the stage and counts. Never log a URL, provider exception or snapshot.
    result.failure += '-error';
  } finally {
    if (started != null) result.elapsedMs = Math.round(performance.now() - started);
    result.mode = service?.desk.session.mode;
    await client.close();
    await server?.close();
    await service?.close();
  }
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [pid, marker] = process.argv.slice(2);
  if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true' ||
      process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.env.SPAREMOUSE_OS_SMOKE !== '1' ||
      process.env.SPAREMOUSE_INBOX !== 'modern' || process.argv.length !== 4 ||
      !/^[1-9]\d*$/.test(pid) || !/^SpareMouse-[0-9a-f]{32}$/.test(marker)) {
    console.error('Requires an isolated modern Windows CI fixture.');
    process.exit(1);
  }
  async function checkBlank() {
    console.log('CHECK');
    const [reply] = await once(process.stdin, 'data', { signal: AbortSignal.timeout(5000) });
    process.stdin.pause();
    return reply.toString().trim() === 'BLANK';
  }
  console.log(JSON.stringify(await trial({ pid: Number(pid), marker, checkBlank, openWindows: createWindows })));
}
