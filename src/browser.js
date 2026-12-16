import { AsyncLocalStorage } from 'node:async_hooks';
import { chromium } from 'playwright-core';
import { browserPolicy, KEYS, REF, VIEWPORT } from './browser-policy.js';

const JPEG = { type: 'jpeg', quality: 80, scale: 'css' };
const NAVIGATION_TIMEOUT = 15_000;

// Playwright otherwise exits the process on SIGINT, before the viewer can drain its queue.
const managed = new AsyncLocalStorage();
export function withManagedShutdown(start) {
  return managed.run(true, start);
}

async function launch({ args, proxy }) {
  const executablePath = process.env.SPAREMOUSE_EXECUTABLE_PATH;
  const candidates = executablePath ? [['Custom Chromium', { executablePath }]] : [
    ['Playwright Chromium', {}],
    ['Microsoft Edge', { channel: 'msedge' }],
    ['Google Chrome', { channel: 'chrome' }],
  ];
  const failures = [];
  for (const [name, options] of candidates) {
    try {
      const browser = await chromium.launch({
        ...options, args, proxy, headless: true, timeout: 15_000,
        chromiumSandbox: process.env.SPAREMOUSE_NO_SANDBOX !== '1',
        ...(managed.getStore() && { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }),
      });
      return { browser, name };
    } catch (error) {
      failures.push(name + ': ' + error.message.split('\n')[0]);
    }
  }
  throw new Error([
    'Could not start a headless browser. Install one with npx playwright-core install chromium --only-shell --no-remove',
    'or set SPAREMOUSE_EXECUTABLE_PATH to a compatible Chromium executable.',
    ...failures,
  ].join('\n'));
}

function text(value) {
  if (typeof value !== 'string' || value.length > 16_384) {
    throw new Error('Expected text up to 16384 characters.');
  }
  return value;
}

function coordinates(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= VIEWPORT.width || y >= VIEWPORT.height) {
    throw new Error('Coordinates must be inside the 960 × 640 viewport.');
  }
  return { x, y };
}

export async function createBrowser({
  origins = [], fixtures = {}, onFrame, onPointer, onLocation, onCrash,
} = {}) {
  const policy = browserPolicy(origins, fixtures);
  const network = await policy.network();
  let browser, name, context, page, cdp, closing, lastFrameUrl;
  let crashed = false;

  function crash(message) {
    if (closing || crashed) return;
    crashed = true;
    onCrash?.(new Error(message));
  }

  function close() {
    closing ??= (async () => {
      try {
        await context?.close();
      } finally {
        await Promise.all([browser?.close(), network.close?.()]);
      }
    })();
    return closing;
  }

  function current(signal) {
    signal?.throwIfAborted();
    const url = page.url();
    return url === 'about:blank' ? url : policy.check(url);
  }

  try {
    ({ browser, name } = await launch(network));
    context = await browser.newContext({
      viewport: VIEWPORT, deviceScaleFactor: 1, acceptDownloads: false,
      serviceWorkers: 'block', offline: policy.offline, permissions: [],
    });
    context.setDefaultTimeout(5_000);
    context.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT);
    page = await context.newPage();
    cdp = await context.newCDPSession(page);
    context.on('page', popup => popup.close().catch(() => {}));
    await policy.install(context, page);
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) onLocation?.(frame.url());
    });
    browser.once('disconnected', () => {
      void network.close?.();
      crash('Browser disconnected.');
    });
    page.once('close', () => crash('The browser tab closed unexpectedly.'));
    page.once('crash', () => crash('The browser tab crashed.'));
    if (onFrame) {
      await page.screencast.start({
        size: VIEWPORT, quality: JPEG.quality,
        onFrame: ({ data }) => {
          if (closing || crashed) return;
          try { lastFrameUrl = current(); } catch { return; }
          onFrame(data);
        },
      });
    }
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }

  async function observe(signal) {
    signal?.throwIfAborted();
    // Permit a fresh revision and a recovery goto without exposing browser UI.
    if (page.url() === 'chrome-error://chromewebdata/') {
      return { url: page.url(), title: 'Navigation failed', tree: '' };
    }
    const url = current(signal);
    const title = await page.title();
    const tree = await page.ariaSnapshot({ mode: 'ai', signal });
    if (url !== current(signal)) throw new Error('The page changed. Observe again.');
    return { url, title: title.slice(0, 512), tree: tree.slice(0, 32_000) };
  }

  async function screenshot(signal) {
    current(signal);
    const picture = await page.screenshot({ ...JPEG, signal });
    current(signal);
    return picture;
  }

  async function input(action, signal) {
    current(signal);
    const { type, x, y, key, deltaY } = action;
    switch (type) {
      case 'point':
      case 'move':
        coordinates(x, y);
        onPointer?.({ x, y, click: type === 'point' });
        if (type === 'point') await page.mouse.click(x, y);
        else await page.mouse.move(x, y);
        break;
      case 'scroll': {
        if (!Number.isFinite(deltaY) || Math.abs(deltaY) > 4096) {
          throw new Error('Scroll delta must be between -4096 and 4096.');
        }
        const pos = coordinates(x ?? VIEWPORT.width / 2, y ?? VIEWPORT.height / 2);
        onPointer?.({ ...pos, click: false });
        await page.mouse.move(pos.x, pos.y);
        current(signal);
        await page.mouse.wheel(0, deltaY);
        break;
      }
      case 'type':
        await page.keyboard.insertText(text(action.text));
        break;
      case 'press':
        if (!KEYS.includes(key)) throw new Error('Unsupported key.');
        await page.keyboard.press(key);
        break;
      default:
        throw new Error('Unsupported browser input.');
    }
    current(signal);
  }

  async function navigate(target, signal) {
    let response, failedCommit = false;
    function capture(res) {
      if (res.request().isNavigationRequest() && res.frame() === page.mainFrame()) response = res;
    }
    function committed(frame) {
      if (frame === page.mainFrame() && frame.url() === 'chrome-error://chromewebdata/') failedCommit = true;
      return failedCommit;
    }
    page.on('framenavigated', committed);
    page.on('response', capture);
    try {
      response = await page.goto(target, { waitUntil: 'domcontentloaded', signal });
    } catch (error) {
      signal?.throwIfAborted();
      // Chromium rejects a failed navigation before its internal error page
      // commits. Wait for this navigation's event even after a prior failure
      // left us at the same error URL. A late commit can cancel the next goto.
      if (!failedCommit && error.message.includes('net::ERR_')) {
        await page.waitForEvent('framenavigated', { predicate: committed, timeout: 1000, signal }).catch(() => {});
      }
      signal?.throwIfAborted();
      // Branded browsers may render a browser error page for an empty 4xx/5xx.
      if (response && error.message.includes('net::ERR_HTTP_RESPONSE_CODE_FAILURE')) {
        return { url: policy.check(response.url()), title: '', status: response.status() };
      }
      throw error;
    } finally {
      page.off('framenavigated', committed);
      page.off('response', capture);
    }
    const title = await page.title();
    // A static document can paint before the screencast starts delivering frames.
    if (onFrame && lastFrameUrl !== current(signal)) {
      const jpeg = await screenshot(signal);
      if (lastFrameUrl !== current(signal)) onFrame(jpeg);
    }
    return { url: current(signal), title: title.slice(0, 512), status: response?.status() ?? null };
  }

  async function perform(action, signal) {
    if (action.type === 'goto') return navigate(policy.check(action.url), signal);
    current(signal);
    if (action.type === 'read') {
      const result = await page.locator(':root').evaluate(root => {
        const doc = root.ownerDocument;
        return {
          title: doc.title.slice(0, 512),
          description: doc.querySelector('meta[name="description"]')?.content?.slice(0, 2048) ?? '',
          heading: doc.querySelector('h1')?.innerText?.trim().slice(0, 512) ?? '',
        };
      }, undefined, { signal });
      return { url: current(signal), ...result };
    }
    if (action.type !== 'click' && action.type !== 'fill') return input(action, signal);
    if (typeof action.ref !== 'string' || !REF.test(action.ref)) throw new Error('Invalid element ref.');
    const target = page.getByRef(action.ref);
    await target.scrollIntoViewIfNeeded({ signal });
    const box = await target.boundingBox({ signal });
    current(signal);
    if (box) {
      onPointer?.({
        x: Math.min(VIEWPORT.width - 1, Math.max(0, Math.round(box.x + box.width / 2))),
        y: Math.min(VIEWPORT.height - 1, Math.max(0, Math.round(box.y + box.height / 2))),
        click: true,
      });
    }
    if (action.type === 'click') await target.click({ signal });
    else await target.fill(text(action.text), { signal });
    current(signal);
  }

  async function act(action, signal) {
    signal?.throwIfAborted();
    try {
      return await perform(action, signal);
    } catch (error) {
      // Cancelling Playwright's wait alone leaves a pending document free to
      // replace the page after the operator takes over (including link clicks).
      if (signal?.aborted || error.name === 'TimeoutError') {
        await cdp.send('Page.stopLoading').catch(() => {});
      }
      if (!signal?.aborted && action.type === 'goto') {
        const code = error.message.match(/net::(ERR_[A-Z0-9_]+)/)?.[1];
        const timeout = error.name === 'TimeoutError' || code?.endsWith('TIMED_OUT');
        if (timeout || (network.proxy && code)) {
          const reason = error.name === 'TimeoutError' ? 'Navigation timed out after ' + NAVIGATION_TIMEOUT / 1000 + ' seconds'
            : timeout ? 'Navigation timed out' : 'Navigation failed';
          let hint = 'Check connectivity and the allowed origins, including redirects.';
          if (network.proxy) hint += ' Check your trusted local HTTPS proxy.';
          else if (/^https:/i.test(action.url)) hint += ' If a proxy is required, set SPAREMOUSE_HTTPS_PROXY.';
          error.message = reason + (code ? ' (' + code + ')' : '') + '. ' + hint;
        }
      }
      throw error;
    }
  }

  return { act, input, observe, screenshot, close, name };
}
