import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { Desk } from './desk.js';
import { validateWindowsMode } from './windows.js';
import { previews } from './discovery.js';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/private.js', ['private.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/windows.js', ['windows.js', 'text/javascript; charset=utf-8']],
  ['/windows.css', ['windows.css', 'text/css; charset=utf-8']],
  ['/language.js', ['language.js', 'text/javascript; charset=utf-8']],
  ['/team.js', ['team.js', 'text/javascript; charset=utf-8']],
  ['/team.css', ['team.css', 'text/css; charset=utf-8']],
  ['/board.js', ['board.js', 'text/javascript; charset=utf-8']],
  ['/board.css', ['board.css', 'text/css; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']]
]);

async function jsonBody(request) {
  if (request.headers['content-type'] !== 'application/json') throw new Error('Expected JSON.');
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > 256 * 1024) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// A single authenticated NDJSON stream. Drop superseded images when a viewer falls behind.
function stream(desk, response, client) {
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' });
  const pending = new Map();
  let blocked = false;
  function flush() {
    while (!blocked && pending.size) {
      const [kind, value] = pending.entries().next().value;
      pending.delete(kind);
      blocked = !response.write(JSON.stringify({ [kind]: kind === 'frame' ? value.toString('base64') : value }) + '\n');
    }
  }
  function send(kind, value) {
    pending.set(kind, value);
    flush();
  }
  response.on('drain', () => { blocked = false; flush(); });
  const state = () => send('state', desk.view(client));
  const frame = data => send('frame', data);
  const pointer = data => send('pointer', data);
  const heartbeat = setInterval(() => send('ping', true), 12_000);
  response.on('close', () => {
    clearInterval(heartbeat);
    desk.off('state', state).off('frame', frame).off('pointer', pointer);
  });
  desk.on('state', state).on('frame', frame).on('pointer', pointer);
  state();
  if (desk.frame) frame(desk.frame);
}

export async function startDesk({ kind = 'demo', pages = [], pace = 1, name = '', desktop = false,
  worker = false, jobs = 2, managed = false, windows = false, windowsMode, openWindows } = {}) {
  if (!windows && windowsMode !== undefined) throw new Error('Use --mode only with mcp --windows.');
  if (windowsMode !== undefined) validateWindowsMode(windowsMode);
  if (windows && (kind !== 'mcp' || worker || desktop || managed || pages.length)) {
    throw new Error('Windows requires its own MCP session without --worker, --desktop or --allow.');
  }
  const board = kind === 'board';
  if (worker && kind !== 'mcp') throw new Error('Only MCP workspaces accept assignments.');
  const team = kind === 'team' ? new (await import('./team.js')).Team({ jobs,
    launch: options => startDesk({ ...options, managed: true, pace }) }) : null;
  const desk = board || team ? null : new Desk({ pace, name, desktop, managed, windows, openWindows });
  let inbox;
  const secret = randomBytes(32).toString('hex');
  const server = createServer(async (request, response) => {
    const { headers, url, method } = request;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const end = (code, value) => {
      response.writeHead(code, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (headers.host !== host || (headers.origin && headers.origin !== origin)) {
      return end(403, { error: 'Invalid origin.' });
    }
    try {
      if (method === 'GET' && assets.has(url)) {
        const [file, type] = assets.get(url);
        const target = url === '/' && windows ? 'windows.html' : url === '/' && (board || team) ? kind + '.html' : file;
        const bytes = await readFile(new URL('../web/' + target, import.meta.url));
        response.writeHead(200, { 'Content-Type': type });
        return response.end(bytes);
      }
      if (method === 'HEAD' && url === '/alive' && desk?.session?.kind === 'mcp') {
        response.writeHead(204, { 'X-Workspace-Id': desk.session.id });
        return response.end();
      }
      const client = headers['x-viewer'];
      if (headers.authorization !== 'Bearer ' + secret || !/^[\w-]{12,80}$/.test(client || '')) {
        return end(401, { error: 'Use the full private link from your terminal.' });
      }
      if (team) {
        if (method === 'GET' && (url === '/team' || url === '/team?frames=1')) {
          return end(200, await team.view(url.endsWith('=1')));
        }
        if (url === '/team' && method === 'POST') return end(200, await team.command(await jsonBody(request), client));
        return end(404, { error: 'Unknown request.' });
      }
      if (board) {
        if (url === '/sessions' && method === 'GET') return end(200, { sessions: await previews() });
        return end(404, { error: 'Unknown request.' });
      }
      if (!desk.session) return end(503, { error: 'Starting a browser.' });
      if (inbox && url === '/worker' && method === 'POST') {
        const body = await jsonBody(request);
        try { return end(200, inbox.command(body)); }
        catch (error) { return end(409, { error: error.message }); }
      }
      if (method === 'GET' && url === '/preview' && kind === 'mcp') {
        const { id, mode, label, reason, engine, url: current, windows: native, windowsMode } = desk.view(client);
        if (native) {
          const target = native.target;
          const scope = target && !['closed', 'error'].includes(mode) ? { write: target.write, screen: target.screen } : null;
          const image = mode === 'running' && native.snapshot?.image;
          return end(200, { id, mode, windowsMode, scope, label, reason, engine, site: mode === 'running' ? target.app : '',
            image: image?.data || '', mimeType: image?.mimeType });
        }
        const visible = mode === 'running' || mode === 'paused';
        return end(200, { id, mode, label, reason, engine, ...(visible && inbox ? { pointer: desk.pointer } : {}),
          site: visible ? new URL(current).hostname : '', image: visible ? desk.frame?.toString('base64') : '' });
      }
      if (url === '/stream' && method === 'GET') return stream(desk, response, client);
      if (url === '/state' && method === 'GET') return end(200, desk.view(client));
      if (url === '/command' && method === 'POST') {
        const result = await desk.command(await jsonBody(request), client);
        return end(200, { ...result, state: desk.view(client) });
      }
      return end(404, { error: 'Unknown request.' });
    } catch (error) {
      if (!response.headersSent) end(400, { error: String(error.message).split(/\r?\n/)[0].slice(0, 300) });
      else response.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  if (desk) desk.origin = origin;
  async function close() {
    server.close();
    server.closeAllConnections();
    await team?.close();
    await desk?.close();
  }
  try {
    await desk?.open(kind, pages);
    if (worker) inbox = new (await import('./worker.js')).WorkerInbox(desk.session);
    if (team) team.start(origin);
  } catch (error) {
    await close();
    throw error;
  }
  return { url: origin + '/#' + secret, desk, inbox, team, close };
}
