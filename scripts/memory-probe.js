// Child of windows-team-memory.ps1. Keep stdout limited to the sampling handshake.
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { startDesk } from '../src/server.js';

const jobs = Number(process.argv[2]);
const input = createInterface({ input: process.stdin, terminal: false });
const commands = input[Symbol.asyncIterator]();
let disconnected = false;
input.on('close', () => { disconnected = true; });
// Do not discover or contact any real MCP sessions on this machine.
process.env.SPAREMOUSE_RUNTIME_DIR = join(tmpdir(), 'sparemouse-probe-' + randomUUID());

async function measure(team) {
  // Each demo adds two independent browser jobs and a merge. Stop the queue
  // after filling the requested slots so a single-slot run never starts job 2.
  for (let i = 0; i < jobs; i += 2) await team.command({ action: 'add', kind: 'demo' });
  await team.command({ action: 'pause' });
  const deadline = performance.now() + 60_000;
  while (!disconnected && performance.now() < deadline) {
    const { tasks } = await team.view();
    if (tasks.some(task => task.state === 'failed' || task.state === 'done')) {
      throw new Error('A workspace ended before sampling.');
    }
    if (tasks.filter(task => task.mode === 'paused').length === jobs) {
      process.stdout.write('paused ' + jobs + '\n');
      if ((await commands.next()).value !== 'close') throw new Error('Sampler disconnected.');
      return;
    }
    for (const { id, mode, label, epoch } of tasks) {
      if (mode === 'running' && label.startsWith('Writing a note for ')) {
        await team.command({ action: 'control', id, target: 'paused', epoch }, 'memory-probe');
      }
    }
    await delay(40);
  }
  throw new Error('The requested browser count was never reached.');
}

try {
  // Let the sampler open a handle to this process before any browser starts.
  // Windows PowerShell 5.1 may prepend a UTF-8 BOM to redirected stdin.
  if (![1, 2, 4].includes(jobs) || (await commands.next()).value?.replace(/^\uFEFF/, '') !== 'start') {
    throw new Error('Run windows-team-memory.ps1.');
  }
  const desk = await startDesk({ kind: 'team', jobs, pace: 0.3 });
  try { await measure(desk.team); } finally { await desk.close(); }
} catch {
  process.exitCode = 1;
} finally {
  input.close();
}
