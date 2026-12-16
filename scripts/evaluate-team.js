import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import pkg from '../package.json' with { type: 'json' };
import { running } from '../src/discovery.js';
import { startDesk } from '../src/server.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));
const elapsed = start => Math.round(performance.now() - start);
const home = 'https://demo.test/';
const field = 'Use case for Swatch';

// Only fixed diagnostic strings can reach stdout or the report. SDK errors may quote payloads.
class CheckError extends Error {}
function check(condition, message) {
  if (!condition) throw new CheckError(message);
}

async function until(read, accepts, message) {
  const start = performance.now();
  do {
    const data = await read();
    if (accepts(data)) return data;
    await delay(80);
  } while (elapsed(start) < 15_000);
  throw new CheckError(message);
}

function operator(link) {
  const { origin, hash } = new URL(link);
  check(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && /^#[a-f0-9]{64}$/.test(hash), 'Invalid private endpoint');
  const headers = { Authorization: 'Bearer ' + hash.slice(1), 'X-Viewer': randomUUID(), 'Content-Type': 'application/json' };
  return async (path, body) => {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    check(response.ok, path + ' returned HTTP ' + response.status);
    return response.json();
  };
}

function worker(name, dir) {
  const env = { SPAREMOUSE_RUNTIME_DIR: dir };
  for (const key of ['PLAYWRIGHT_BROWSERS_PATH', 'SPAREMOUSE_EXECUTABLE_PATH', 'SPAREMOUSE_NO_SANDBOX']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const client = new Client({ name: 'eval-' + name, version: pkg.version });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--worker', '--name', name], env, stderr: 'pipe'
  });
  const replies = [];
  let stderr = '';
  transport.stderr.setEncoding('utf8').on('data', part => { stderr += part; });

  async function start() {
    await client.connect(transport, { timeout: 45_000 });
    replies.push(JSON.stringify([client.getServerVersion(), client.getInstructions(), client.getServerCapabilities()]));
    const tools = await client.listTools();
    replies.push(JSON.stringify(tools));
    for (const tool of ['task_next', 'task_finish', 'browser_inspect', 'browser_step']) {
      check(tools.tools.some(row => row.name === tool), name + ' missing ' + tool);
    }
    const status = await call('browser_status');
    check(status.origins.length === 1 && status.origins[0] === new URL(home).origin,
      name + ' must have only the offline demo origin');
  }

  async function call(tool, args = {}, reject = false) {
    const reply = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 25_000 });
    replies.push(JSON.stringify(reply));
    check(!!reply.isError === reject, name + (reject ? ' accepted forbidden ' : ' failed ') + tool);
    if (!reject) return JSON.parse(reply.content[0].text);
  }
  const inspect = () => call('browser_inspect');
  async function step(snapshot, label, text) {
    const line = snapshot.tree.split('\n').find(row => row.includes('"' + label + '"'));
    const ref = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1];
    check(ref, name + ' missing ' + label);
    const action = text === undefined ? { type: 'click', ref } : { type: 'fill', ref, text };
    const result = await call('browser_step', { revision: snapshot.revision, action });
    check(result.applied && result.snapshot?.url === home, name + ' lost its offline snapshot');
    return result.snapshot;
  }
  async function claim(task, input = '') {
    const data = await until(() => call('task_next', { waitMs: 2000 }), row => row.taskId, name + ' claim timed out');
    check(data.taskId === task.id && data.instructions === task.instructions &&
      data.input === input && Number.isInteger(data.epoch), name + ' received the wrong task or input');
    return data;
  }
  async function empty() {
    const data = await call('task_next', { waitMs: 120 });
    check(!data.taskId && ['idle', 'finished'].includes(data.state), name + ' received an unexpected task');
  }
  async function finish({ taskId, epoch }, { revision }, result, reject = false) {
    const reply = await call('task_finish', { taskId, epoch, revision, result }, reject);
    if (!reject) check(reply.finished === true, name + ' did not confirm completion');
  }
  function audit(tokens, otherMarker) {
    const transcript = replies.join('\n') + '\n' + stderr;
    check(!tokens.some(token => transcript.includes(token)), name + ' exposed a viewer credential');
    check(!transcript.includes(otherMarker), name + ' received the other worker’s private text');
  }
  return { name, start, call, inspect, step, claim, empty, finish, audit,
    marker: name + '-' + randomUUID(), pid: () => transport.pid, close: () => client.close() };
}

async function writeNote(agent) {
  const initial = await agent.inspect();
  check(initial.url === home, agent.name + ' must start on the offline demo');
  const selected = await agent.step(initial, 'Add Swatch');
  await agent.step(selected, field, agent.marker);
  const fresh = await agent.inspect();
  check(fresh.tree.includes(agent.marker), agent.name + ' lost its note');
  return fresh;
}

async function trial(index) {
  const started = performance.now();
  const row = { index, passed: false };
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-eval-team-'));
  const previous = process.env.SPAREMOUSE_RUNTIME_DIR;
  process.env.SPAREMOUSE_RUNTIME_DIR = dir;
  const agents = [];
  const tokens = [];
  let team;
  let phase = 'worker startup';
  try {
    const scout = worker('Scout', dir);
    const editor = worker('Editor', dir);
    agents.push(scout, editor);
    const connections = await Promise.allSettled(agents.map(agent => agent.start()));
    for (const connection of connections) if (connection.status === 'rejected') throw connection.reason;

    phase = 'private discovery';
    const active = await until(running, items => items.length === 2, 'Expected exactly two private CLI processes');
    for (const agent of agents) {
      const record = active.find(item => item.worker && item.pid === agent.pid() && item.name === agent.name);
      check(record, agent.name + ' process identity mismatch');
      agent.id = record.id;
      agent.owner = operator(record.url);
      tokens.push(new URL(record.url).hash.slice(1));
    }
    const discovery = performance.now();
    team = await startDesk({ kind: 'team', jobs: 2 });
    tokens.push(new URL(team.url).hash.slice(1));
    check(new Set(tokens).size === 3 && scout.id !== editor.id, 'Endpoints must have independent credentials');
    const request = operator(team.url);
    const queue = body => request('/team', body);
    const waitFor = (accepts, message) => until(() => queue(), accepts, message);
    const board = await waitFor(view => view.workers.length === 2, 'Team did not find both workers');
    check(board.limit === 2 && !board.tasks.length && agents.every(agent =>
      board.workers.some(item => item.id === agent.id && item.name === agent.name)), 'Team workspace mismatch');
    row.teamDiscoveryMs = elapsed(discovery);
    row.startupMs = elapsed(started);

    async function add(agent, title, instructions, after) {
      const { ids } = await queue({ action: 'add', kind: 'agent', workerId: agent.id, title, instructions, after });
      check(ids?.length === 1 && typeof ids[0] === 'string', 'Expected one task ID');
      return { id: ids[0], instructions, agent };
    }
    const status = (view, task) => view.tasks.find(item => item.id === task.id)?.state;
    phase = 'paused queue';
    await queue({ action: 'pause' });
    const a = await add(scout, 'Read the price', 'Find Swatch and record this private note: ' + scout.marker);
    const b = await add(editor, 'Prepare the row', 'Add Swatch and write this draft: ' + editor.marker);
    const c = await add(editor, 'Publish the price', 'Replace the draft with the supplied result.', a.id);
    const tasks = [a, b, c];
    check(new Set(tasks.map(task => task.id)).size === 3, 'Expected distinct tasks');
    await Promise.all(agents.map(agent => agent.empty()));
    const paused = await queue();
    check(paused.paused && paused.tasks.length === 3 && tasks.every(task => status(paused, task) === 'queued'),
      'A task escaped the paused queue');
    row.pausedQueued = 3;

    phase = 'parallel claims';
    const resume = performance.now();
    await queue({ action: 'resume' });
    const [first, draft] = await Promise.all([scout.claim(a), editor.claim(b)]);
    await waitFor(view => !view.paused && [a, b].every(task => status(view, task) === 'running') &&
      status(view, c) === 'queued', 'Did not observe both workers running together');
    row.dispatchMs = elapsed(resume);
    row.concurrentWorkers = 2;

    phase = 'parallel form edits';
    const edits = performance.now();
    const [left, right] = await Promise.all(agents.map(writeNote));
    check(!left.tree.includes(editor.marker) && !right.tree.includes(scout.marker), 'Crossed browser contents');
    row.parallelEditsMs = elapsed(edits);
    row.isolatedNotes = true;

    phase = 'operator takeover';
    let state = await scout.owner('/state');
    const control = async (target, note = '') => {
      const response = await scout.owner('/command', {
        id: state.id, epoch: state.epoch, command: 'control', target, note
      });
      state = response.state;
      check(state.mode === target, 'Unexpected operator mode');
    };
    const takeover = performance.now();
    await control('human');
    check(state.writer && (await scout.call('browser_status')).mode === 'human', 'Operator did not gain control');
    row.takeoverMs = elapsed(takeover);
    await scout.call('task_next', { waitMs: 0 }, true);
    await scout.call('browser_inspect', {}, true);
    await scout.finish(first, left, 'unapproved', true);
    const draftResult = 'Draft saved';
    const stillLive = await editor.inspect();
    check(stillLive.tree.includes(editor.marker), 'Editor lost its draft during takeover');
    await editor.finish(draft, stillLive, draftResult);
    await waitFor(view => status(view, b) === 'done' && status(view, c) === 'queued', 'Dependency started too soon');
    await editor.empty();

    phase = 'fresh claim after handback';
    await control('running', 'Reviewed ' + scout.marker);
    await scout.call('browser_inspect', {}, true);
    await scout.finish(first, left, 'outdated', true);
    const current = await scout.claim(a);
    check(current.epoch !== first.epoch, 'Control epoch did not change');
    const approved = await scout.inspect();
    check(approved.note === 'Reviewed ' + scout.marker && approved.tree.includes(scout.marker), 'Lost the handback note');
    await scout.finish(first, approved, 'old epoch', true);
    await scout.finish(current, left, 'old revision', true);
    row.staleFinishesRejected = 4;
    const price = approved.tree.match(/- article "Swatch, \$(\d+) per month,/u)?.[1];
    check(price === '9', 'Unexpected offline price');
    const handoff = 'Swatch ' + price + ' USD per month · 复核 ' + randomUUID().slice(0, 8);

    phase = 'finish while paused';
    await queue({ action: 'pause' });
    await scout.finish(current, approved, handoff);
    await waitFor(view => view.paused && status(view, a) === 'done' && status(view, c) === 'queued',
      'Pausing must allow completion but prevent the next start');
    await editor.empty();
    row.finishedWhilePaused = true;

    phase = 'dependent result';
    const released = performance.now();
    await queue({ action: 'resume' });
    const publish = await editor.claim(c, handoff);
    row.handoffMs = elapsed(released);
    const previousDraft = await editor.inspect();
    check(previousDraft.tree.includes(editor.marker) && !previousDraft.tree.includes(handoff),
      'Result must arrive as input, not as a browser edit');
    await editor.step(previousDraft, field, publish.input);
    const final = await editor.inspect();
    check(final.tree.split(handoff).length === 2 && !final.tree.includes(editor.marker), 'Dependent edit mismatch');
    await editor.finish(publish, final, publish.input);
    await editor.finish(publish, final, 'duplicate', true);
    const completed = await waitFor(view => tasks.every(task => status(view, task) === 'done'), 'Tasks did not finish');
    const expected = [handoff, draftResult, handoff];
    check(completed.tasks.length === 3 && tasks.every((task, i) => completed.tasks.some(item =>
      item.id === task.id && item.workerId === task.agent.id && item.result === expected[i] && !item.issue)),
      'Final results or acknowledgements differ');
    await Promise.all(agents.map(agent => agent.empty()));
    row.completed = 3;
    row.exactHandoff = true;
    row.duplicateRejected = true;
    row.passed = true;
  } catch (error) {
    row.error = phase + ' failed' + (error instanceof CheckError ? ' (' + error.message + ')' : '');
  } finally {
    const closing = performance.now();
    try {
      const [scheduler] = await Promise.allSettled([team?.close()]);
      const closed = await Promise.allSettled(agents.map(agent => agent.close()));
      const files = await readdir(dir);
      for (const file of files) {
        if (/^[a-f0-9-]{36}\.json$/.test(file)) await unlink(join(dir, file));
      }
      await rmdir(dir);
      row.cleanShutdown = files.length === 0 && scheduler.status === 'fulfilled' &&
        closed.every(item => item.status === 'fulfilled');
      check(row.cleanShutdown, 'A workspace did not shut down cleanly');
      if (tokens.length === 3) {
        for (const agent of agents) agent.audit(tokens, agents.find(other => other !== agent).marker);
        row.privateDataIsolated = true;
      }
    } catch (error) {
      row.passed = false;
      row.error ??= error instanceof CheckError ? error.message : 'Cleanup failed';
    }
    if (previous === undefined) delete process.env.SPAREMOUSE_RUNTIME_DIR;
    else process.env.SPAREMOUSE_RUNTIME_DIR = previous;
    row.shutdownMs = elapsed(closing);
    row.totalMs = elapsed(started);
  }
  return row;
}

let values;
try {
  ({ values } = parseArgs({ options: {
    runs: { type: 'string', default: '3' }, json: { type: 'string' }
  } }));
} catch { /* Print usage without echoing arguments. */ }
const runs = Number(values?.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
  console.error('Use node scripts/evaluate-team.js [--runs 1..100] [--json path]. On Windows, use npm.cmd for npm scripts.');
  process.exitCode = 1;
} else {
  const report = {
    date: new Date().toISOString(), version: pkg.version, node: process.version, platform: process.platform,
    arch: process.arch, sandbox: process.env.SPAREMOUSE_NO_SANDBOX !== '1', runs, passed: 0, trials: []
  };
  for (let i = 1; i <= runs; i++) {
    const result = await trial(i).catch(() => ({ index: i, passed: false, error: 'Runtime setup failed' }));
    report.trials.push(result);
    if (result.passed) report.passed++;
    else process.exitCode = 1;
    console.log(JSON.stringify(result));
  }
  if (values.json) {
    await mkdir(dirname(values.json), { recursive: true });
    await writeFile(values.json, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(report.passed + '/' + runs + ' team trials passed.');
}
