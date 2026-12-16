import assert from 'node:assert/strict';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { advertise } from '../src/discovery.js';
import { startDesk } from '../src/server.js';
import { viewer } from '../scripts/viewer.js';

test('private board discovers live MCP instances and stops showing previews during takeover', { timeout: 50_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-board-'));
  const original = process.env.SPAREMOUSE_RUNTIME_DIR;
  process.env.SPAREMOUSE_RUNTIME_DIR = dir;
  const board = await startDesk({ kind: 'board' });
  const first = await startDesk({ kind: 'mcp', name: 'Design' });
  const second = await startDesk({ kind: 'mcp', name: 'QA' });
  const browser = await viewer();
  const dispose = [];
  t.after(async () => {
    if (original) process.env.SPAREMOUSE_RUNTIME_DIR = original;
    else delete process.env.SPAREMOUSE_RUNTIME_DIR;
    await Promise.all(dispose.map(stop => stop()));
    await Promise.all([board.close(), first.close(), second.close(), browser.close()]);
    await rmdir(dir);
  });
  const url = new URL(board.url);
  assert.equal((await fetch(url.origin + '/sessions')).status, 401);
  const page = await browser.newPage();
  page.setDefaultTimeout(12_000);
  await page.goto(board.url);
  await page.waitForSelector('#empty-board:visible');
  const removeFirst = await advertise(first.url, first.desk.session.id, first.desk.name);
  dispose.push(removeFirst, await advertise(second.url, second.desk.session.id, second.desk.name));
  const cards = page.locator('#sessions .workspace');
  await cards.nth(1).waitFor();
  assert.deepEqual((await cards.locator('.workspace-name').allTextContents()).sort(), ['Design', 'QA']);
  await page.waitForFunction(() => [...document.querySelectorAll('.preview')].filter(el => el.naturalWidth === 960).length === 2);
  const design = cards.filter({ hasText: 'Design' });
  const newTab = page.waitForEvent('popup');
  await design.locator('button.open').click();
  const human = await newTab;
  await human.click('#take');
  await human.waitForSelector('.remote.owned');
  await page.bringToFront();
  await page.waitForSelector('.workspace[data-mode=human]');
  assert.equal(await design.locator('.preview').isVisible(), false);
  assert.equal(await cards.filter({ hasText: 'QA' }).locator('.preview').isVisible(), true);
  const response = await fetch(url.origin + '/sessions', {
    headers: { Authorization: 'Bearer ' + url.hash.slice(1), 'X-Viewer': 'board-viewer' }
  });
  const { sessions } = await response.json();
  assert.equal(sessions[0].image, '');
  assert.equal(sessions[0].site, '');
  assert.ok(sessions[1].image.length > 200);
  await removeFirst();
  await design.waitFor({ state: 'detached' });
  assert.equal(await cards.count(), 1);
});
