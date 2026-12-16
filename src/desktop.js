import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { KEYS, VIEWPORT } from './browser-policy.js';

const IMAGE = 'sparemouse-desktop:0.3.0';
const LEGACY_IMAGE = 'sparemouse-desktop:0.2.0';
const LOCATION = 'desktop://linux/';
const MIB = 1024 * 1024;
const x = z.int().min(0).lt(VIEWPORT.width);
const y = z.int().min(0).lt(VIEWPORT.height);
const inputs = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('click'), ref: z.enum(['e1', 'e2', 'e3']) }),
  z.strictObject({ type: z.literal('point'), x, y }),
  z.strictObject({ type: z.literal('move'), x, y }),
  z.strictObject({ type: z.literal('scroll'), x: x.default(480), y: y.default(320), deltaY: z.int().min(-4096).max(4096) }),
  z.strictObject({ type: z.literal('type'), text: z.string().refine(s =>
    s.length <= 32768 && !s.includes('\0') && s.isWellFormed() && [...s].length <= 16384) }),
  z.strictObject({ type: z.literal('press'), key: z.enum([...KEYS, 'ControlOrMeta+S', 'Alt+Tab']) }),
]);

function docker(args, host, interactive = false) {
  const env = { ...process.env };
  if (host) {
    delete env.DOCKER_CONTEXT;
    delete env.DOCKER_HOST;
    args = ['--host', host, ...args];
  }
  return childProcess.spawn('docker', args, {
    env, windowsHide: true, shell: false, stdio: [interactive ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
}

async function command(args, host) {
  const proc = docker(args, host);
  let output = '';
  proc.stdout.setEncoding('utf8').on('data', chunk => { if (output.length < 4096) output += chunk; });
  proc.stderr.resume();
  try {
    const [code] = await once(proc, 'close', { signal: AbortSignal.timeout(5000) });
    if (code !== 0 || output.length > 4096) throw new Error();
    return output.trim();
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Docker CLI not found. Install Docker to use the Linux desktop.');
    if (proc.exitCode === null) proc.kill('SIGKILL');
    throw new Error('Docker command failed. Check your local Docker context and daemon.');
  }
}

async function localHost() {
  const host = await command(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!/^unix:\/\/\/[^/\\\s][^\\\r\n\0]*$/.test(host) && !/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/.test(host)) {
    throw new Error('Select a local Docker context with a Unix socket or Windows named pipe. Remote Docker is unsupported.');
  }
  return host;
}

class MissingLocalImage extends Error {}

function exitError(stderr, code, image) {
  if (code === 125 && /no such image|unable to find image/i.test(stderr) && stderr.includes(image)) {
    return new MissingLocalImage('Local image ' + IMAGE + ' is missing. Build the desktop image first.');
  }
  if (/no such image|unable to find image|pull access denied/i.test(stderr)) {
    return new Error('Local image ' + IMAGE + ' is missing. Build the desktop image first.');
  }
  if (/daemon|permission denied|cannot connect|connect to docker/i.test(stderr)) {
    return new Error('Cannot start the desktop. Check local Docker daemon access and Linux container support.');
  }
  return new Error('Linux desktop worker exited unexpectedly. Check Docker and the local ' + IMAGE + ' image.');
}

function validSheet(rows) {
  if (!Array.isArray(rows) || rows.length > 10_000) return false;
  let cells = 0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length > 256) return false;
    cells += row.length;
    if (cells > 100_000 || row.some(cell => typeof cell !== 'string' || !cell.isWellFormed())) return false;
  }
  return Buffer.byteLength(JSON.stringify(rows)) <= MIB;
}

export async function createDesktop(options = {}) {
  const host = await localHost();
  try {
    return await launch(host, IMAGE, options);
  } catch (error) {
    // The old image speaks the same protocol. Only fall back when Docker itself
    // reported that the new local image was absent, before a worker could start.
    if (!(error instanceof MissingLocalImage)) throw error;
    return launch(host, LEGACY_IMAGE, options);
  }
}

async function launch(host, image, { onFrame, onPointer, onLocation, onCrash }) {
  const id = randomUUID();
  const name = 'sparemouse-' + id;
  const label = 'io.sparemouse.session=' + id;
  const proc = docker([
    'run', '--rm', '--init', '-i', '--pull=never', '--name', name, '--label', label, '--log-driver=none',
    '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--pids-limit=256', '--memory=1g', '--cpus=2', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777',
    '--shm-size=128m', '--user', '10001:10001', image,
  ], host, true);

  const exited = Promise.withResolvers();
  let ready = false, stopped = false, closing, startupError, poll, active;
  let tail = Promise.resolve(), queued = 0, seq = 0;
  let stderr = '', line = '', bytes = 0;

  function close(error) {
    if (closing) return closing;
    if (!ready) startupError = error;
    clearInterval(poll);
    closing = Promise.resolve().then(async () => {
      if (!stopped) {
        proc.stdin.end();
        await Promise.race([exited.promise, delay(1000, undefined, { ref: false })]);
      }
      if (!stopped || (error && ready && proc.exitCode !== 0)) {
        if (!stopped) proc.kill('SIGKILL');
        // A stuck CLI can leave a container behind. Require both our label and
        // our exact name, then remove only the immutable ID they identified.
        const lookup = () => command(['container', 'ls', '-aq', '--no-trunc', '--filter', 'label=' + label,
          '--filter', 'name=^/' + name + '$'], host);
        const owned = await lookup();
        if (/^[a-f0-9]{64}$/.test(owned)) {
          try { await command(['container', 'rm', '-f', owned], host); }
          catch (removalError) {
            // --rm can finish between the lookup and removal. Only a confirmed
            // empty lookup counts as success. Never try to remove a second ID.
            if (await lookup()) throw removalError;
          }
        }
      }
    }).finally(() => {
      active?.reject(error ?? new Error('Desktop closed.'));
      active = undefined;
    });
    if (ready && error) onCrash?.(error);
    return closing;
  }

  function fail(error) {
    void close(error).catch(() => {});
  }

  proc.stderr.setEncoding('utf8').on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
  proc.once('error', () => fail(new Error('Could not launch the Docker CLI.')));
  proc.once('close', code => {
    stopped = true;
    exited.resolve();
    if (!closing) fail(exitError(stderr, code, image));
  });
  proc.stdin.on('error', error => {
    // EPIPE also occurs when Docker reports a missing image. Let close report the cause.
    if (error.code !== 'EPIPE') fail(new Error('Desktop input stream failed.'));
  });
  proc.stdout.on('error', () => fail(new Error('Desktop output stream failed.')));
  proc.stdout.setEncoding('utf8').on('data', chunk => {
    if (closing) return;
    bytes += Buffer.byteLength(chunk);
    if (!active || bytes > 7 * MIB) return fail(new Error('Unexpected or oversized desktop response.'));
    line += chunk;
    if (!chunk.includes('\n')) return;
    let reply;
    try { reply = JSON.parse(line); } catch { /* handled below */ }
    line = '';
    bytes = 0;
    if (reply?.id !== active.id || Object.hasOwn(reply, 'result') === Object.hasOwn(reply, 'error') ||
        (Object.hasOwn(reply, 'error') && typeof reply.error !== 'string')) {
      return fail(new Error('Invalid desktop worker response.'));
    }
    if (typeof reply.error === 'string') active.reject(new Error(reply.error.split(/\r?\n/)[0].slice(0, 280)));
    else active.resolve(reply.result);
    active = undefined;
  });

  // Serialize the NDJSON channel. Never send a cancelled action queued behind
  // a frame. Once dispatched, wait for its reply or close the broken desktop.
  async function request(action, signal, timeout = 5000) {
    if (closing) throw new Error('Desktop closed.');
    if (queued >= 3) throw new Error('Desktop busy. Try again after the current operation.');
    const deadline = performance.now() + timeout;
    queued++;
    const work = tail.then(async () => {
      if (closing) throw startupError ?? new Error('Desktop closed.');
      signal?.throwIfAborted();
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error('Desktop request timed out before dispatch.');
      if ('x' in action) onPointer?.({ x: action.x, y: action.y, click: action.type === 'point' });
      const id = ++seq;
      const job = Promise.withResolvers();
      active = { id, reject: job.reject, resolve: job.resolve };
      const timer = setTimeout(() => fail(new Error('Desktop worker timed out. Start a new workspace.')), remaining);
      try {
        proc.stdin.write(JSON.stringify({ id, action }) + '\n');
        const result = await job.promise;
        signal?.throwIfAborted();
        return result;
      } finally {
        clearTimeout(timer);
      }
    });
    tail = work.catch(() => {});
    try { return await work; } finally { queued--; }
  }

  async function observe(signal) {
    // A cold start includes the container, X server, window manager and editor.
    const state = await request({ type: 'observe' }, signal, ready ? 5000 : 50_000);
    if (typeof state?.title !== 'string' || typeof state.tree !== 'string') throw new Error('Invalid desktop observation.');
    return { url: LOCATION, title: state.title.slice(0, 512), tree: state.tree.slice(0, 32000) };
  }

  async function screenshot(signal) {
    const frame = await request({ type: 'frame' }, signal);
    if (typeof frame !== 'string' || frame.length > 2 * MIB || frame.length % 4 || !frame.startsWith('/9j/')) {
      throw new Error('Invalid desktop frame.');
    }
    const image = Buffer.from(frame, 'base64');
    if (image.readUInt16BE(image.length - 2) !== 0xffd9) throw new Error('Incomplete desktop frame.');
    return image;
  }

  async function input(action, signal) {
    signal?.throwIfAborted();
    const parsed = inputs.safeParse(action);
    if (!parsed.success) throw new Error('Unsupported desktop input or invalid arguments.');
    const data = parsed.data;
    // A paste or save may wait for both a GTK response and async app work.
    const fileInput = data.type === 'type' || data.key === 'ControlOrMeta+S';
    await request(data, signal, data.type === 'click' ? 25_000 : fileInput ? 10_000 : 5000);
  }

  async function notes() {
    const value = await request({ type: 'notes' });
    if (typeof value !== 'string' || Buffer.byteLength(value) > MIB || !value.isWellFormed()) {
      throw new Error('Expected a UTF-8 Notes.txt file up to 1 MiB.');
    }
    return value;
  }

  async function sheet() {
    const rows = await request({ type: 'sheet' }, undefined, 10_000);
    if (!validSheet(rows)) throw new Error('Invalid desktop sheet. Expected rows of strings up to 1 MiB.');
    return rows;
  }

  try {
    await observe();
    if (startupError) throw startupError;
    ready = true;
    onLocation?.(LOCATION);
    if (onFrame) {
      let previous, publishing = false;
      poll = setInterval(async () => {
        if (closing || queued || publishing) return;
        publishing = true;
        try {
          const image = await screenshot();
          if (closing || previous?.equals(image)) return;
          previous = image;
          await onFrame(image);
        } catch (error) { fail(error); } finally { publishing = false; }
      }, 250);
    }
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  return { name: 'Linux desktop', act: input, input, observe, screenshot, notes, sheet, close: () => close() };
}
