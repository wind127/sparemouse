import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { startDesk } from '../src/server.js';
import { viewer, connect } from '../scripts/viewer.js';

test('a failed viewer navigation closes the page and keeps the private URL out of diagnostics', async () => {
  const url = 'http://127.0.0.1:12345/#' + 'a'.repeat(64);
  let closed = false;
  const browser = { newPage: async () => ({
    setDefaultTimeout() {},
    async goto() { throw Object.assign(new Error('Navigation to ' + url), { name: 'TimeoutError' }); },
    async close() { closed = true; },
  }) };
  await assert.rejects(connect(browser, url), error =>
    error.message.includes('Timed out') && !error.stack.includes(url) && !error.cause);
  assert.equal(closed, true);
});

async function open(t, options) {
  const server = await startDesk(options);
  let browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { await server.close(); }
  });
  browser = await viewer();
  const page = await connect(browser, server.url);
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  t.after(() => assert.deepEqual(failures, []));
  return { ...server, page };
}

async function download(page) {
  const pending = page.waitForEvent('download');
  await page.click('#download');
  const file = await pending;
  const data = [];
  for await (const bytes of await file.createReadStream()) data.push(bytes);
  return { name: file.suggestedFilename(), text: Buffer.concat(data).toString('utf8') };
}

test('viewer checks the private link, keeps a draft, pauses and exports the real sheet', { timeout: 45_000 }, async t => {
  const { page, desk, url } = await open(t, { pace: 0.08 });
  const address = new URL(url);
  const headers = { Authorization: 'Bearer ' + address.hash.slice(1), 'X-Viewer': 'viewer-e2e-check' };
  assert.equal((await fetch(address.origin + '/state')).status, 401);
  assert.equal((await fetch(address.origin + '/state', { headers: { ...headers, Origin: 'https://different.test' } })).status, 403);
  assert.equal((await fetch(address.origin + '/state', { headers })).status, 200);
  assert.equal(page.url(), address.origin + '/');
  await page.reload();
  await page.waitForSelector('#start:visible');
  const traffic = [];
  page.on('request', request => traffic.push([request.url(), request.postData()]));
  await page.click('#start');
  await page.keyboard.type('local-draft-145');
  await page.click('#pause-task');
  await page.waitForSelector('#resume:visible');
  assert.equal(desk.session.mode, 'paused');
  await page.click('#take');
  await page.waitForSelector('.remote.owned');
  assert.equal(desk.session.mode, 'human');
  await page.click('#resume');
  await page.waitForSelector('#download:visible');
  assert.match(await page.inputValue('#draft'), /local-draft-145/);
  assert.ok(!JSON.stringify(traffic).includes('local-draft-145'));
  assert.ok(traffic.every(([url]) => new URL(url).origin === address.origin));
  const { name, text } = await download(page);
  assert.equal(name, 'kitpick.csv');
  assert.equal(text, '\uFEFF"Tool","Monthly USD","Use case"\r\n"Glyph","6","Draw SVG icons"\r\n' +
    '"Swatch","9","Build color palettes"\r\n"Stacklet","12","Create mockups"\r\n');
  for (const width of [320, 390, 820, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 768 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, 'Horizontal overflow at ' + width);
  }
});

test('link sheet starts an isolated browser and exports page metadata', { timeout: 35_000 }, async t => {
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<meta name="description" content="Local sample"><title>Playbook</title><h1>Test links</h1>');
  }).listen(0, '127.0.0.1');
  t.after(() => { site.close(); site.closeAllConnections(); });
  await once(site, 'listening');
  const url = 'http://127.0.0.1:' + site.address().port + '/guide';
  const { page, desk } = await open(t, { pace: 0.05 });
  const first = desk.session.id;
  await page.click('#links');
  await page.fill('#pages', url);
  await page.click('#build');
  await page.waitForSelector('#download:visible');
  assert.notEqual(desk.session.id, first);
  assert.equal(desk.session.kind, 'links');
  const { text, name } = await download(page);
  assert.equal(name, 'sources.csv');
  assert.match(text, /"Playbook","Test links","Local sample","OK"/);
});

test('takeover scales pointer and keyboard input and sends a handback note only after confirmation', { timeout: 35_000 }, async t => {
  const { page, desk } = await open(t, { kind: 'mcp' });
  const session = desk.session;
  const snapshot = await session.inspect();
  const line = snapshot.tree.split('\n').find(line => line.includes('button "Add Swatch"'));
  const ref = line.match(/ref=(\w+)/)[1];
  await session.perform(snapshot.revision, { type: 'click', ref });
  const fresh = await session.inspect();
  await session.requestHelp(fresh.revision, 'Please enter a use case');
  await page.waitForSelector('#resume:visible');
  await page.click('#take');
  await page.waitForSelector('.remote.owned');
  const box = await page.locator('#screen').boundingBox();
  await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.735);
  await page.keyboard.type('Check this');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('蓝');
  await page.click('#resume');
  await page.waitForSelector('#handback[open]');
  assert.equal(session.mode, 'human');
  await page.fill('#note', 'Field reviewed');
  await page.click('#return');
  await page.waitForSelector('#pause-task:visible');
  const read = await session.inspect();
  assert.equal(read.note, 'Field reviewed');
  assert.match(read.tree, /Check thi蓝/);
});
