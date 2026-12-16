import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { advertise } from '../src/discovery.js';
import { startDesk } from '../src/server.js';
import { openViewer, viewerOptions } from '../src/viewer-window.js';

test('only demo, board and team support one --open, in either order with --jobs', () => {
  for (const args of ['--open', 'demo --open', 'board --open', 'team --open', 'team --open --jobs 3', 'team --jobs 3 --open']) {
    const kind = args.startsWith('team') ? 'team' : args.startsWith('board') ? 'board' : 'demo';
    const expected = kind === 'team' ? { kind, jobs: args.includes('3') ? 3 : 2 } : { kind };
    assert.deepEqual(viewerOptions(args.split(' ')), expected);
  }
  for (const args of ['--open --open', 'board --open extra', 'demo --jobs 2 --open', 'doctor --open', 'mcp --open',
    'watch --open', 'collect --open', 'team --open --open', 'team --jobs --open 1', 'team --open --jobs 0',
    'team --jobs 1 --jobs 2 --open', 'team --open --jobs 5', 'team --open --jobs 2x']) {
    assert.throws(() => viewerOptions(args.split(' ')), /--open/);
  }
});

const address = 'http://127.0.0.1:5001/#' + 'a'.repeat(64);

test('rejected addresses and failed launches never print a capability or skip service cleanup', async () => {
  for (const url of [address.replace('127.0.0.1', 'localhost'), address.replace('/#', '/bad#'), address]) {
    const starts = [];
    let stops = 0, logs = 0;
    const events = new EventEmitter();
    await assert.rejects(openViewer({ kind: 'board' }, {
      events, print: () => logs++, start: async () => ({ url, close: async () => stops++ }),
      launch: async options => { starts.push(options); throw new Error(url); }
    }), error => error.message.includes('without --open') && !error.stack.includes(url));
    assert.equal(starts.length > 0, url === address);
    for (const options of starts) {
      assert.equal(options.headless, false);
      assert.equal(options.chromiumSandbox, process.env.SPAREMOUSE_NO_SANDBOX !== '1');
      assert.doesNotMatch(JSON.stringify(options), /[0-9a-f]{64}|headless[-_]shell/i);
    }
    assert.equal(stops, 1);
    assert.equal(logs, 0);
    assert.deepEqual(events.eventNames(), []);
  }
});

test('Ctrl+C while a launch is settling closes the late browser exactly once', async () => {
  const events = new EventEmitter();
  let app = 0, window = 0, logs = 0;
  await openViewer({ kind: 'team', jobs: 2 }, {
    events, print: () => logs++, start: async () => ({ url: address, close: async () => app++ }),
    launch: async () => {
      events.emit('SIGINT');
      events.emit('SIGTERM');
      return { browser: () => null, close: async () => window++ };
    }
  });
  assert.deepEqual([app, window, logs], [1, 1, 0]);
  assert.deepEqual(events.eventNames(), []);
});

test('a viewer closing with its browser still checks both resources for real shutdown errors', async () => {
  for (const failure of [null, 'service', 'browser']) {
    const events = new EventEmitter();
    const closed = [];
    const resource = name => ({ close: async () => {
      closed.push(name);
      if (failure === name) throw new Error('Private context ' + address);
    } });
    const run = openViewer({ kind: 'demo' }, {
      events, start: async () => ({ url: address, ...resource('service') }),
      launch: async () => {
        events.emit('SIGINT');
        return { browser: () => resource('browser'), ...resource('context') };
      }
    });
    if (failure) {
      await assert.rejects(run, error => error.message.includes('viewer closed') && !error.stack.includes(address));
    } else await run;
    assert.deepEqual(closed.sort(), ['browser', 'service']);
    assert.deepEqual(events.eventNames(), []);
  }
});

// Exercise the real window lifecycle without ever showing a window on a test machine.
async function headless(options) {
  const executablePath = process.env.SPAREMOUSE_EXECUTABLE_PATH;
  const launch = overrides => chromium.launchPersistentContext('', { ...options, headless: true, ...overrides });
  if (executablePath) return launch({ channel: undefined, executablePath });
  // Prefer the shell installed in CI, and keep the product's local browser fallback.
  try { return await launch({ channel: undefined }); }
  catch (error) {
    if (!options.channel) throw error;
    return launch({});
  }
}

async function isolatedRegistry() {
  const before = process.env.SPAREMOUSE_RUNTIME_DIR;
  const dir = await mkdtemp(join(tmpdir(), 'sparemouse-window-'));
  process.env.SPAREMOUSE_RUNTIME_DIR = dir;
  return async () => {
    if (before === undefined) delete process.env.SPAREMOUSE_RUNTIME_DIR;
    else process.env.SPAREMOUSE_RUNTIME_DIR = before;
    await rmdir(dir);
  };
}

test('demo and team wait for a working viewer before confirming and drain on Ctrl+C',
  { timeout: 55_000 }, async t => {
    t.after(await isolatedRegistry());
    for (const kind of ['demo', 'team']) {
      const events = new EventEmitter(), ready = Promise.withResolvers();
      let app, context;
      const run = openViewer(viewerOptions([kind, '--open']), {
        events, print: ready.resolve, start: async options => app = await startDesk(options),
        launch: async options => context = await headless(options)
      });
      try {
        const output = await Promise.race([ready.promise, run]);
        assert.match(output, /window opened/);
        assert.doesNotMatch(output, /127\.0\.0\.1|[a-f0-9]{64}/);
        const [page] = context.pages();
        assert.ok(page.url() === new URL(app.url).origin + '/');
        if (kind === 'demo') {
          assert.equal(await page.locator('#live').evaluate(image => image.naturalWidth), 960);
          await checkSetupPrompt(page);
        } else assert.ok(await page.locator('#try').isVisible());
      } finally {
        events.emit('SIGINT');
        await run;
      }
      assert.deepEqual(context.pages(), []);
      await assert.rejects(fetch(new URL('/alive', app.url)));
    }
  });

async function checkSetupPrompt(page) {
  // Keep the operator's real clipboard and private URLs out of the test.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async value => {
        if (window.denyClipboard) throw new Error('Denied');
        window.copied = value;
      }
    } });
  });
  const modal = page.locator('#agent-modal');
  for (const denied of [false, true]) {
    if (denied) {
      await page.click('#language');
      await page.setViewportSize({ width: 360, height: 720 });
      await page.evaluate(() => { window.denyClipboard = true; });
    }
    await page.click('#connect');
    await page.click('#copy-setup');
    await page.waitForSelector('#copy-status:not(:empty)');
    const text = await page.evaluate(denied => denied ? getSelection().toString() : window.copied, denied);
    assert.equal(text, await page.textContent('#setup-prompt'));
    assert.match(text, /Codex .*https:\/\/github\.com\/wind127\/sparemouse\/blob\/main\/INSTALL\.md$/);
    assert.doesNotMatch(text, /127\.0\.0\.1|[a-f0-9]{64}/);
    assert.equal(await modal.locator('a').count(), 0);
    await modal.locator('summary').click();
    assert.match(await page.textContent('#watch'), / board --open$/);
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
    await modal.locator('summary').click();
    await modal.locator('.dismiss').click();
  }
}

test('an offline board opens its own workspace and closes all viewer tabs with the main tab',
  { timeout: 55_000 }, async t => {
    const restore = await isolatedRegistry();
    const events = new EventEmitter(), ready = Promise.withResolvers();
    let worker, dispose, context, run, board;
    t.after(async () => {
      events.emit('SIGINT');
      await run?.catch(() => {});
      await dispose?.();
      await worker?.close();
      await restore();
    });
    worker = await startDesk({ kind: 'mcp' });
    dispose = await advertise(worker.url, worker.desk.session.id, 'Window');
    run = openViewer({ kind: 'board' }, {
      events, print: ready.resolve, start: async options => board = await startDesk(options),
      launch: async options => context = await headless(options)
    });
    const output = await Promise.race([ready.promise, run]);
    assert.match(output, /window opened/);
    assert.doesNotMatch(output, /127\.0\.0\.1|[a-f0-9]{64}/);
    const [main] = context.pages();
    assert.ok(main.url() === new URL(board.url).origin + '/');
    await main.evaluate(async origin => {
      window.open('about:blank');
      await window.openWorkspace(origin + '/#' + '0'.repeat(64));
    }, new URL(worker.url).origin);
    assert.equal(context.pages().length, 1);
    const opened = context.waitForEvent('page', { timeout: 10_000 });
    await main.click('#sessions .open');
    const child = await opened;
    await child.waitForFunction(() => document.querySelector('#live')?.naturalWidth === 960);
    assert.ok(child.url() === new URL(worker.url).origin + '/');
    assert.equal(context.pages().length, 2);
    await main.close();
    await run;
    assert.ok(child.isClosed());
    assert.equal(worker.desk.session.mode, 'running');
    await assert.rejects(fetch(new URL('/alive', board.url)));
    assert.deepEqual(events.eventNames(), []);
  });
