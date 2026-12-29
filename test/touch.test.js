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
  const options = { viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true };
  const page = await browser.newPage(options);
  page.setDefaultTimeout(10_000);
  const inputs = [];
  const record = request => {
    if (!request.url().endsWith('/command')) return;
    const body = request.postDataJSON();
    if (body.command === 'input') inputs.push(body.action);
  };
  page.on('request', record);
  await page.goto(url);
  await page.locator('#take').tap();
  await page.waitForSelector('.remote.owned');
  await page.evaluate(() => scrollTo(0, 0));
  const rect = await page.locator('#keyboard').boundingBox();
  const x = Math.round(rect.x + rect.width / 2);
  const y = Math.round(rect.y + rect.height * .85);
  const distance = Math.round(rect.height * .6);
  const cdp = await page.context().newCDPSession(page);
  // Use a deliberate drag cadence. With back-to-back CDP events, Chromium
  // treats the next tap as stopping a fling instead of activating the button.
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
  const previous = inputs.length;
  await page.locator('#handback .dismiss').first().click();
  await page.locator('#keyboard').evaluate(el => {
    for (const options of [
      { deltaY: 1, ctrlKey: true }, { deltaY: 0, deltaX: 50 },
      { deltaY: -2, deltaMode: 1 }, { deltaY: 1, deltaMode: 2 }
    ]) el.dispatchEvent(new WheelEvent('wheel', { ...options, cancelable: true }));
  });
  await page.locator('#resume').tap();
  await page.waitForSelector('#handback[open]');
  assert.deepEqual(inputs.slice(previous).map(action => action.deltaY), [-32, 640]);
  await page.locator('#return').tap();
  await page.waitForSelector('#pause-task:visible');
  assert.ok(Number((await session.inspect()).title) > 0, 'the remote page actually scrolled');

  inputs.length = 0;
  await session.control({ target: 'human', epoch: session.epoch }, 'other-viewer');
  await page.waitForSelector('#badge[data-mode=human]', { state: 'attached' });
  assert.ok(await page.locator('#keyboard').isDisabled());
  // Test spectator scrolling in a separate tab. On Edge, momentum can continue
  // for several frames after scrollTo and move a later tap outside the preview.
  const observer = await browser.newPage(options);
  observer.setDefaultTimeout(10_000);
  observer.on('request', record);
  await observer.goto(url);
  await observer.waitForSelector('#badge[data-mode=human]', { state: 'attached' });
  assert.ok(await observer.locator('#keyboard').isDisabled());
  const passive = await observer.context().newCDPSession(observer);
  const display = await observer.locator('#screen').boundingBox();
  const tap = { x: display.x + display.width / 2, y: display.y + display.height * .85 };
  await passive.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tap] });
  await passive.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...tap, y: tap.y - distance }] });
  await passive.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await observer.waitForFunction(() => scrollY > 0);
  assert.deepEqual(inputs, [], 'watching another operator leaves normal page scrolling intact');
  await observer.close();
  await page.bringToFront();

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
  assert.deepEqual(inputs, [], 'dragging and stale gestures must not trigger a tap');
  const sent = page.waitForRequest(req => req.url().endsWith('/command') && req.postDataJSON()?.action?.type === 'point');
  await page.locator('#keyboard').tap();
  await sent;

  // The second finger lands just outside the preview.
  const top = (await page.locator('#keyboard').boundingBox()).y;
  const pinch = (type, radius) => touch(type,
    { x, y: top + 110 + radius, id: 1 }, { x, y: top - radius, id: 2 });
  assert.deepEqual(await page.evaluate(({ x, top }) =>
    [top + 130, top - 20].map(y => document.elementFromPoint(x, y)?.id === 'keyboard'), { x, top }), [true, false]);
  await pinch('touchStart', 20);
  for (let radius = 35; radius <= 85; radius += 10) await pinch('touchMove', radius);
  await touch('touchEnd');
  await page.waitForFunction(() => visualViewport.scale > 1);
  await page.locator('#resume').press('Enter');
  await page.waitForSelector('#handback[open]');
  assert.deepEqual(inputs.map(action => action.type), ['point'], 'only the fresh tap is sent');
});
