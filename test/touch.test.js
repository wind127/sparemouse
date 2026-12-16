import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { startDesk } from '../src/server.js';
import { viewer } from '../scripts/viewer.js';

test('a swipe scrolls only the owned preview and cannot cross a handoff', { timeout: 45_000 }, async t => {
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>0</title><body style="height:2400px">' +
      '<script>onscroll = () => { document.title = String(scrollY) }</script>');
  }).listen(0, '127.0.0.1');
  t.after(() => { site.close(); site.closeAllConnections(); });
  await once(site, 'listening');
  const origin = 'http://127.0.0.1:' + site.address().port;
  const { desk, url, close } = await startDesk({ kind: 'mcp', pages: [origin] });
  t.after(close);
  const session = desk.session;
  await session.perform((await session.inspect()).revision, { type: 'goto', url: origin });

  const browser = await viewer();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10_000);
  const inputs = [];
  page.on('request', request => {
    if (!request.url().endsWith('/command')) return;
    const body = request.postDataJSON();
    if (body.command === 'input') inputs.push(body.action);
  });
  await page.goto(url);
  await page.locator('#take').tap();
  await page.waitForSelector('.remote.owned');
  await page.evaluate(() => scrollTo(0, 0));
  const rect = await page.locator('#keyboard').boundingBox();
  const x = Math.round(rect.x + rect.width / 2);
  const y = Math.round(rect.y + rect.height * .85);
  const distance = Math.round(rect.height * .6);
  const cdp = await page.context().newCDPSession(page);
  // A realistic drag cadence prevents Chromium interpreting the next tap as a fling stop.
  let timestamp = Date.now() / 1000;
  const touch = (type, ...touchPoints) => {
    timestamp += .12;
    return cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp });
  };
  const start = () => touch('touchStart', { x, y });
  const move = dy => touch('touchMove', { x, y: y - dy });

  // Hold the first request to exercise input backpressure without network delays.
  const { promise: held, resolve: release } = Promise.withResolvers();
  await page.route('**/command', async route => {
    await held;
    await route.continue();
  }, { times: 1 });
  await start();
  for (let dy = 12; dy < distance; dy += 10) await move(dy);
  await move(distance);
  await touch('touchEnd');
  release();
  assert.equal(await page.evaluate(() => scrollY), 0, 'viewer stays in place');
  await page.locator('#resume').tap();
  await page.waitForSelector('#handback[open]');
  assert.ok(inputs.length > 0 && inputs.every(action => action.type === 'scroll'), 'swipe scrolls without a click');
  assert.ok(inputs.length <= 2, 'moves behind the first scroll were coalesced');
  const scaled = Math.round(distance * 640 / rect.height);
  assert.ok(Math.abs(inputs.reduce((sum, action) => sum + action.deltaY, 0) - scaled) <= 1);
  await page.locator('#return').tap();
  await page.waitForSelector('#pause-task:visible');
  assert.ok(Number((await session.inspect()).title) > 0, 'the remote page actually scrolled');

  inputs.length = 0;
  await session.control({ target: 'human', epoch: session.epoch }, 'other-viewer');
  await page.waitForSelector('#badge[data-mode=human]', { state: 'attached' });
  assert.ok(await page.locator('#keyboard').isDisabled());
  await page.evaluate(() => scrollTo(0, 0));
  await start();
  await move(distance);
  await touch('touchEnd');
  await page.waitForFunction(() => scrollY > 0);
  assert.deepEqual(inputs, [], 'watching another operator leaves normal page scrolling intact');

  await session.control({ target: 'paused', epoch: session.epoch }, 'other-viewer');
  await page.locator('#take').tap();
  await page.waitForSelector('.remote.owned');
  await page.evaluate(() => scrollTo(0, 0));
  await start();
  await session.control({ target: 'paused', epoch: session.epoch }, 'other-viewer');
  await page.waitForSelector('#take:visible');
  await page.locator('#take').click();
  await page.waitForSelector('.remote.owned');
  await move(distance);
  await touch('touchEnd');
  await page.evaluate(() => scrollTo(0, 0));
  // A short horizontal drag can still synthesize a browser click.
  await start();
  await touch('touchMove', { x: x + 12, y });
  await touch('touchEnd');
  await page.touchscreen.tap(x, y);

  // The second finger lands just outside the preview.
  const pinch = (type, radius) => touch(type,
    { x, y: y - 100 + radius, id: 1 }, { x, y: y - 230 - radius, id: 2 });
  await pinch('touchStart', 20);
  for (let radius = 35; radius <= 85; radius += 10) await pinch('touchMove', radius);
  await touch('touchEnd');
  await page.waitForFunction(() => visualViewport.scale > 1);
  await page.locator('#resume').press('Enter');
  await page.waitForSelector('#handback[open]');
  assert.deepEqual(inputs.map(action => action.type), ['point'], 'only the fresh tap is sent');
});
