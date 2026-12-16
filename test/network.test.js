import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { createServer as createTLS } from 'node:https';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createBrowser } from '../src/browser.js';
import { browserPolicy } from '../src/browser-policy.js';

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('error', () => {}).on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    for (const socket of sockets) socket.destroy();
  });
  return server.address().port;
}

function setProxy(t, value) {
  const old = process.env.SPAREMOUSE_HTTPS_PROXY;
  if (value === undefined) delete process.env.SPAREMOUSE_HTTPS_PROXY;
  else process.env.SPAREMOUSE_HTTPS_PROXY = value;
  t.after(() => {
    if (old === undefined) delete process.env.SPAREMOUSE_HTTPS_PROXY;
    else process.env.SPAREMOUSE_HTTPS_PROXY = old;
  });
}

// Generate a throwaway key in memory. Windows Git includes OpenSSL.
function certificate(t) {
  let openssl = 'openssl';
  if (process.platform === 'win32') {
    const lib = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    openssl = resolve(lib, '../../../usr/bin/openssl.exe');
  }
  const pem = execFileSync(openssl, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=allowed.test', '-keyout', '-',
  ], { stdio: 'pipe' });
  const spki = createPublicKey(pem).export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(spki).digest('base64');
  const launch = chromium.launch.bind(chromium);
  t.mock.method(chromium, 'launch', options => launch({
    ...options, args: [...options.args, '--ignore-certificate-errors-spki-list=' + pin],
  }));
  return { key: pem, cert: pem };
}

function probe(proxy, path, authenticated = true) {
  const headers = {};
  if (authenticated) {
    const token = Buffer.from(proxy.username + ':' + proxy.password).toString('base64');
    headers['Proxy-Authorization'] = 'Basic ' + token;
  }
  return new Promise((resolve, reject) => {
    const req = request(proxy.server, { method: 'CONNECT', path, headers, agent: false });
    req.on('error', reject).on('connect', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode);
    }).end();
  });
}

test('only the explicit loopback proxy is considered, and offline fixtures never use it', async t => {
  setProxy(t, undefined);
  const policy = browserPolicy(['https://allowed.test'], {});
  assert.equal((await policy.network()).proxy, undefined);
  for (const value of [
    'https://127.0.0.1:8080', 'http://localhost:8080', 'http://127.1:8080', 'http://[::1]:8080',
    'http://127.0.0.1:0', 'http://127.0.0.1:65536', 'http://127.0.0.1', 'http://127.0.0.1:80/path',
    'http://127.0.0.1:88/?a', 'http://secret@127.0.0.1:80', 'http://127.0.0.1:80#x',
  ]) {
    process.env.SPAREMOUSE_HTTPS_PROXY = value;
    await assert.rejects(policy.network(), e => e.message.includes('SPAREMOUSE_HTTPS_PROXY') &&
      !e.message.includes('secret') && !e.message.includes(value));
  }
  const demo = browserPolicy(['https://allowed.test'], { 'https://demo.test/': {} });
  assert.equal(demo.offline, true);
  assert.equal((await demo.network()).proxy, undefined);
  assert.equal((await browserPolicy(['http://allowed.test'], {}).network()).proxy, undefined);
});

test('the per-session listener requires its own password and an exact CONNECT authority', async t => {
  let calls = 0;
  const upstream = createServer().on('connect', (_, socket) => {
    calls++;
    socket.end('HTTP/1.1 302 Found\r\nLocation: https://outside.test/\r\n\r\n');
  });
  const port = await listen(t, upstream);
  setProxy(t, 'http://127.0.0.1:' + port);
  const policy = browserPolicy(['https://allowed.test', 'https://allowed.test:8443'], {});
  const a = await policy.network();
  const b = await policy.network();
  t.after(() => Promise.all([a.close(), b.close()]));
  assert.equal(await probe(a.proxy, 'allowed.test:443', false), 407);
  assert.equal(await probe({ ...b.proxy, server: a.proxy.server }, 'allowed.test:443'), 407);
  for (const path of ['allowed.test:80', 'sub.allowed.test:443', '127.0.0.1:443', 'allowed.test.:443']) {
    assert.equal(await probe(a.proxy, path), 403);
  }
  await assert.rejects(fetch(a.proxy.server, { method: 'POST' }), TypeError);
  assert.equal(calls, 0);
  assert.equal(await probe(a.proxy, 'allowed.test:8443'), 502);
  assert.equal(calls, 1);
  await a.close();
  await assert.rejects(probe(a.proxy, 'allowed.test:443'), { code: 'ECONNREFUSED' });
});

test('the filter releases pending tunnels and also closes when browser startup fails', async t => {
  const upstream = createServer();
  const port = await listen(t, upstream);
  setProxy(t, 'http://127.0.0.1:' + port);
  const origins = ['https://allowed.test'];
  const network = await browserPolicy(origins, {}).network();
  t.after(() => network.close());
  const timeout = { signal: AbortSignal.timeout(5000) };
  const connected = once(upstream, 'connect', timeout);
  const pending = assert.rejects(probe(network.proxy, 'allowed.test:443'), { code: 'ECONNRESET' });
  const [, socket] = await connected;
  // Node's CONNECT server allows a half-open socket. Its readable end sees
  // the peer's FIN but the test server still owns the writable half.
  const disconnected = once(socket, 'end', timeout);
  socket.resume();
  await network.close();
  await Promise.all([pending, disconnected]);
  socket.end();
  let proxy;
  t.mock.method(chromium, 'launch', async options => {
    proxy = options.proxy;
    throw new Error('Simulated launch failure');
  });
  await assert.rejects(createBrowser({ origins }), /Could not start/);
  await assert.rejects(probe(proxy, 'allowed.test:443'), { code: 'ECONNREFUSED' });
});

test('Chromium tunnels TLS, blocks disallowed redirects including loopback, and keeps HTTP direct', async t => {
  const requests = [], tunnels = [], unexpected = [];
  let leaked = false;
  const other = await listen(t, createServer((req, res) => {
    unexpected.push(req.url);
    res.end();
  }));
  const direct = await listen(t, createServer((req, res) => {
    if (req.headers['proxy-authorization']) leaked = true;
    res.end('<title>Direct</title>');
  }));
  const tls = createTLS(certificate(t), (req, res) => {
    requests.push(req.url);
    if (req.headers['proxy-authorization'] || req.headers.authorization) leaked = true;
    if (req.url === '/redirect') return res.writeHead(302, { location: '/home' }).end();
    if (req.url === '/outside') return res.writeHead(302, { location: 'https://outside.test/' }).end();
    if (req.url === '/local') return res.writeHead(302, { location: 'http://127.0.0.1:' + other }).end();
    if (req.url === '/tls-local') return res.writeHead(302, { location: 'https://127.0.0.1:' + target + '/denied' }).end();
    if (req.url === '/auth') return res.writeHead(401, { 'www-authenticate': 'Basic realm="Site"' }).end();
    if (req.url === '/script.js') return res.end('document.title="Reached"');
    if (req.url === '/home') return res.writeHead(200, { 'content-type': 'text/html' }).end(
      '<h1>Waiting</h1><script src="/script.js"></script><img src="/outside"><img src="/local">' +
      '<img src="https://outside.test/pixel"><img src="/tls-local"><img src="/auth"><script>open("/popup");' +
      'new WebSocket("wss://allowed.test/socket").onclose=()=>document.querySelector("h1").textContent="Closed"' +
      '</script>');
    if (req.url !== '/favicon.ico') unexpected.push(req.url);
    res.writeHead(404).end();
  });
  const target = await listen(t, tls);
  const upstream = createServer().on('connect', (req, socket, head) => {
    tunnels.push(req.url);
    if (req.headers['proxy-authorization'] || req.headers.authorization) leaked = true;
    if (req.url !== 'allowed.test:443') return socket.destroy();
    const dest = connect(target, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) dest.write(head);
      socket.pipe(dest).pipe(socket);
    });
    dest.on('error', () => socket.destroy());
    socket.on('close', () => dest.destroy());
  });
  const proxyPort = await listen(t, upstream);
  setProxy(t, 'http://127.0.0.1:' + proxyPort);
  const http = 'http://127.0.0.1:' + direct;
  const https = 'https://allowed.test';
  const browser = await createBrowser({ origins: [http, https] });
  t.after(() => browser.close());
  const go = url => browser.act({ type: 'goto', url });
  await assert.rejects(go('https://outside.test/'), /outside/);
  assert.equal((await go(https + '/redirect')).title, 'Reached');
  await delay(300);
  assert.equal((await browser.act({ type: 'read' })).heading, 'Closed');
  for (const path of ['/outside', '/tls-local', '/local']) {
    await assert.rejects(go(https + path));
    assert.equal((await browser.observe()).title, 'Navigation failed');
  }
  assert.equal((await go(http)).title, 'Direct');
  assert.ok(tunnels.length && tunnels.every(value => value === 'allowed.test:443'));
  assert.ok(requests.includes('/script.js'));
  assert.ok(requests.includes('/auth'));
  assert.equal(leaked, false);
  assert.deepEqual(unexpected, []);
});

test('a closed upstream fails clearly without direct fallback or endpoint disclosure', async t => {
  let reached = false;
  const target = await listen(t, createTLS(certificate(t), (_, res) => { reached = true; res.end(); }));
  const closed = createServer();
  const port = await listen(t, closed);
  await new Promise(done => closed.close(done));
  setProxy(t, 'http://127.0.0.1:' + port);
  const url = 'https://127.0.0.1:' + target;
  const browser = await createBrowser({ origins: [url] });
  t.after(() => browser.close());
  await assert.rejects(browser.act({ type: 'goto', url }),
    e => /proxy/i.test(e.message) && !e.message.includes(String(port)));
  assert.equal(reached, false);
});
