import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createBrowser } from '../src/browser.js';
import { browserPolicy } from '../src/browser-policy.js';

async function until(check) {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for browser state.');
    await delay(40);
  }
}

async function site(t, serve) {
  const server = createServer(serve).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('the allowlist is exact, with no ambient network access', () => {
  for (const value of ['https://*.test', 'file:///tmp', 'https://a.test/sub', 'https://user@a.test']) {
    assert.throws(() => browserPolicy([value], {}));
  }
  const check = browserPolicy(['https://a.test'], {}).check;
  assert.equal(check('https://a.test:443/doc#one'), 'https://a.test/doc#one');
  for (const value of ['https://a.test:444/', 'http://a.test', 'https://b.a.test', 'data:text/plain,test']) {
    assert.throws(() => check(value));
  }
  assert.throws(() => browserPolicy([], {}).check('https://a.test/'));
});

test('real offline browser streams JPEG, handles manual input, and cancels a waiting click', async t => {
  const url = 'https://demo.test/';
  const html = `<!doctype html><title>Notes</title><meta name="description" content="Offline">
    <style>body{height:1800px}input{position:absolute;top:90px;left:260px;height:24px}</style>
    <h1>Draft</h1><input aria-label="Name">
    <button onclick="document.querySelector('h1').textContent=document.querySelector('input').value">Save</button>
    <button disabled>Waiting</button>
    <script>onscroll = () => document.title = 'Scrolled'</script>`;
  const pointers = [], locations = [], crashes = [];
  let frame;
  const browser = await createBrowser({
    fixtures: { [url]: { body: html, contentType: 'text/html; charset=utf-8' } },
    origins: ['https://other.test'],
    onFrame: data => { frame = data; }, onPointer: point => pointers.push(point),
    onLocation: location => locations.push(location), onCrash: error => crashes.push(error),
  });
  t.after(() => browser.close());
  assert.deepEqual(await browser.observe(), { url: 'about:blank', title: '', tree: '' });
  assert.deepEqual(await browser.act({ type: 'goto', url }), { url, title: 'Notes', status: 200 });
  await until(() => frame?.length);
  for (const jpeg of [frame, await browser.screenshot()]) {
    assert.ok(Buffer.isBuffer(jpeg));
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
  }
  assert.deepEqual(locations, [url]);
  const { tree } = await browser.observe();
  const ref = name => tree.split('\n').find(line => line.includes(name)).match(/ref=(e\d+)/)[1];
  await browser.act({ type: 'fill', ref: ref('Name'), text: 'Draft' });
  await browser.input({ type: 'move', x: 10, y: 20 });
  await browser.input({ type: 'point', x: 284, y: 102 });
  assert.deepEqual(pointers.at(-1), { x: 284, y: 102, click: true });
  await browser.input({ type: 'press', key: 'ControlOrMeta+A' });
  await browser.input({ type: 'type', text: '你好，世界' });
  await browser.act({ type: 'click', ref: ref('Save') });
  assert.deepEqual(await browser.act({ type: 'read' }), {
    url, title: 'Notes', description: 'Offline', heading: '你好，世界',
  });
  const signal = AbortSignal.timeout(150);
  await assert.rejects(browser.act({ type: 'click', ref: ref('Waiting') }, signal),
    error => error.name === 'AbortError' || error === signal.reason);
  await browser.act({ type: 'scroll', deltaY: 450 });
  await until(async () => (await browser.act({ type: 'read' })).title === 'Scrolled');
  await assert.rejects(browser.input({ type: 'goto', url }), /Unsupported/);
  await assert.rejects(browser.input({ type: 'press', key: 'Control+V' }), /Unsupported/);
  await assert.rejects(browser.act({ type: 'point', x: 960, y: 20 }), /viewport/);
  await assert.rejects(browser.act({ type: 'goto', url: 'https://other.test' }), /outside/);
  await browser.close();
  assert.deepEqual(crashes, []);
});

test('allowed HTTP origins work while other ports, popups, sockets and redirects are blocked', async t => {
  const unexpected = [];
  let controller, disconnected;
  const other = await site(t, (req, res) => {
    unexpected.push(req.url);
    res.end('Not allowed');
  });
  const allowed = await site(t, (req, res) => {
    if (req.url === '/start') return res.writeHead(302, { location: '/home' }).end();
    if (req.url === '/redirect') return res.writeHead(302, { location: other + '/final' }).end();
    if (req.url === '/slow') {
      res.on('close', () => { disconnected = true; });
      controller.abort();
      return;
    }
    if (req.url === '/asset.js') return res.end('document.title="Ready"');
    if (req.url === '/home') return res.writeHead(200, { 'content-type': 'text/html' }).end(`
      <h1>Local</h1><a href="/slow">Slow</a><script src="/asset.js"></script>
      <img src="${other}/image"><img src="/redirect">
      <script>
        open('/popup');
        const socket = new WebSocket('ws://' + location.host + '/socket');
        socket.onclose = () => document.querySelector('h1').textContent='Closed';
      </script>`);
    if (!['/favicon.ico', '/missing'].includes(req.url)) unexpected.push(req.url);
    res.writeHead(404).end();
  });
  const browser = await createBrowser({ origins: [allowed] });
  t.after(() => browser.close());
  assert.deepEqual(await browser.act({ type: 'goto', url: allowed + '/start' }), {
    url: allowed + '/home', title: 'Ready', status: 200,
  });
  await until(async () => (await browser.act({ type: 'read' })).heading === 'Closed');
  const ref = (await browser.observe()).tree.match(/link "Slow".*ref=(e\d+)/)[1];
  for (const action of [{ type: 'goto', url: allowed + '/slow' }, { type: 'click', ref }]) {
    controller = new AbortController();
    disconnected = false;
    await assert.rejects(browser.act(action, controller.signal), { name: 'AbortError' });
    await until(() => disconnected);
    assert.equal((await browser.observe()).url, allowed + '/home');
  }
  await assert.rejects(browser.act({ type: 'goto', url: other }), /outside/);
  await assert.rejects(browser.act({ type: 'goto', url: allowed + '/redirect' }));
  assert.equal((await browser.observe()).tree, '');
  assert.equal((await browser.act({ type: 'goto', url: allowed + '/missing' })).status, 404);
  assert.deepEqual(unexpected, []);
});
