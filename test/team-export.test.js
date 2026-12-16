import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viewer } from '../scripts/viewer.js';
import { startDesk } from '../src/server.js';

test('link sheet counts match the download after a browser fails to start and a task is cancelled',
  { timeout: 65_000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'sparemouse-export-'));
    const saved = ['SPAREMOUSE_RUNTIME_DIR', 'SPAREMOUSE_EXECUTABLE_PATH'].map(key => [key, process.env[key]]);
    let service, browser;
    t.after(async () => {
      await Promise.all([service?.close(), browser?.close()]);
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rmdir(directory);
    });
    process.env.SPAREMOUSE_RUNTIME_DIR = directory;
    const seen = [];
    const site = createServer((req, res) => {
      if (req.url === '/favicon.ico') return res.writeHead(204).end();
      seen.push(req.url);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<title>Color</title><h1>靛青</h1>');
    });
    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    t.after(() => { site.close(); site.closeAllConnections(); });
    const source = 'http://127.0.0.1:' + site.address().port;
    service = await startDesk({ kind: 'team', jobs: 2, pace: .1 });
    browser = await viewer();
    const page = await browser.newPage({ locale: 'en-US' });
    page.setDefaultTimeout(20_000);
    const summary = page.locator('#link-summary');
    const add = async paths => {
      await page.click('#links');
      await page.fill('#urls', paths.map(path => source + path).join('\n'));
      await page.click('#collect button[type=submit]');
    };
    await page.goto(service.url);
    await page.locator('#try').waitFor();
    assert.ok(await summary.isHidden());
    await add(['/blue']);
    await summary.waitFor();
    assert.equal(await summary.innerText(), '1 collected · 0 failed · 0 cancelled');
    assert.equal(await page.locator('#link-count').innerText(), '(1 row)');

    await page.click('#hold');
    await page.locator('#hold-info').waitFor();
    process.env.SPAREMOUSE_EXECUTABLE_PATH = join(directory, 'missing-browser');
    await add(['/offline', '/cancel']);
    await page.locator('#list li:nth-child(3)').waitFor();
    assert.ok(await summary.isHidden());
    assert.ok(await page.locator('#save-links').isDisabled());
    await page.click('#list li:last-child .cancel');
    await page.click('#proceed');
    await page.locator('#list li[data-state=cancelled]').waitFor();
    await page.click('#hold');
    await summary.waitFor();
    assert.equal(await summary.innerText(), '1 collected · 1 failed · 1 cancelled');
    assert.equal(await page.locator('#link-count').innerText(), '(2 rows)');
    assert.equal(await page.locator('#save span').innerText(), 'Save this row');
    await page.click('#language');
    assert.equal(await summary.innerText(), '成功 1 · 失败 1 · 已取消 1');
    assert.equal(await page.locator('#link-count').innerText(), '（2 行）');
    assert.equal(await page.locator('#save span').innerText(), '下载这一行');
    await page.click('#list li[data-state=failed] .details');
    assert.match(await page.locator('#text').innerText(), /无法启动浏览器/);
    const single = page.waitForEvent('download');
    await page.click('#save');
    const row = await readFile(await (await single).path(), 'utf8');
    await page.setViewportSize({ width: 360, height: 760 });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    const download = page.waitForEvent('download');
    await page.click('#save-links');
    const sheet = await readFile(await (await download).path(), 'utf8');
    const expected = '\uFEFF"Source","Final URL","Title","Heading","Description","Status"\r\n' +
      `"${source}/blue","${source}/blue","Color","靛青","","OK"\r\n` +
      `"${source}/offline","","","","","Failed: Browser did not start"\r\n`;
    assert.ok(sheet === expected, 'The export must include only the collected row and the fixed failure label');
    const [header, , failure] = expected.split('\r\n');
    assert.ok(row === [header, failure, ''].join('\r\n'), 'Single-row export must match its row in the sheet');
    assert.deepEqual(seen, ['/blue']);

    // Another operator adds and cancels a URL between our last refresh and the actual export.
    await page.route('**/team', async route => {
      await service.team.command({ action: 'pause' });
      const { ids } = await service.team.command({ action: 'add', kind: 'links', urls: [source + '/late'] });
      await service.team.command({ action: 'cancel', id: ids[0] });
      await service.team.command({ action: 'resume' });
      await route.continue();
    }, { times: 1 });
    await page.click('#save-links');
    await page.locator('#feedback').waitFor();
    assert.equal(await page.locator('#feedback').innerText(), '链接列表有变化，请核对后再导出。');
    await page.locator('#list li:nth-child(4)').waitFor();
    assert.equal(await summary.innerText(), '成功 1 · 失败 1 · 已取消 2');
    await page.click('#clear');
    await page.click('#proceed');
    await page.locator('#try').waitFor();
    assert.ok(await summary.isHidden());
    assert.equal(await summary.textContent(), '');

    // No rows to save and history cannot be cleared while the unrelated demo is queued.
    await page.click('#hold');
    await page.locator('#hold-info').waitFor();
    await add(['/skip']);
    await page.locator('#list li[data-state=queued]').waitFor();
    await page.click('#demo');
    await page.locator('#list li:nth-child(4)').waitFor();
    await page.click('#list li:first-child .cancel');
    await page.click('#proceed');
    await summary.waitFor();
    assert.equal(await summary.innerText(), '成功 0 · 失败 0 · 已取消 1');
    assert.ok(await page.locator('#save-links').isHidden());
    assert.ok(await page.locator('#clear').isHidden());
  });
