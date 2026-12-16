import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { startDesk } from '../src/server.js';
import { viewer, connect } from './viewer.js';

const { values } = parseArgs({ options: {
  runs: { type: 'string', default: '3' },
  pace: { type: 'string', default: '1' },
  json: { type: 'string' }
} });
const runs = Number(values.runs);
const pace = Number(values.pace);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 100, 'Use --runs 1..100');
assert.ok(pace >= 0 && pace <= 3, 'Use --pace 0..3');
const expected = [
  { Tool: 'Glyph', 'Monthly USD': 6, 'Use case': 'Draw SVG icons' },
  { Tool: 'Swatch', 'Monthly USD': 9, 'Use case': 'Build color palettes' },
  { Tool: 'Stacklet', 'Monthly USD': 12, 'Use case': 'Create mockups' }
];

async function arm(page) {
  await page.evaluate(() => {
    const draft = document.querySelector('#draft');
    const image = document.querySelector('#live');
    window.measure = { blur: 0, frames: 0 };
    draft.addEventListener('blur', () => window.measure.blur++);
    image.addEventListener('load', () => window.measure.frames++);
  });
}

async function result(page, expectedText) {
  const actual = await page.locator('#draft').inputValue();
  const counts = await page.evaluate(() => window.measure);
  return { ...counts, textExact: actual === expectedText };
}

async function typing(browser, injectBlur = false) {
  const start = performance.now();
  const { url, desk, close } = await startDesk({ pace });
  let page;
  try {
    page = await connect(browser, url);
    const draft = page.locator('#draft');
    const original = await draft.inputValue();
    let clicks = 0;
    desk.on('pointer', pointer => { if (pointer.click) clicks++; });
    await page.click('#start');
    await page.waitForFunction(() => document.activeElement?.id === 'draft');
    await arm(page);
    const began = performance.now();
    if (injectBlur) {
      // Negative control inside this throwaway viewer only, never on the user's desktop.
      await page.evaluate(() => document.querySelector('#expand-view').focus());
      await page.keyboard.type('lost');
      await draft.focus();
      const probe = await result(page, original + 'lost');
      assert.ok(probe.blur > 0 && !probe.textExact, 'The foreground detector missed a forced blur.');
      return { detected: true };
    }
    let sent = '';
    const sequence = 'keepTyping12345';
    do {
      const key = sequence[sent.length % sequence.length];
      await page.keyboard.type(key);
      sent += key;
      await delay(55);
      if (performance.now() - began > 90_000) throw new Error('The task timed out.');
    } while (desk.session.mode === 'running');
    const end = performance.now();
    const observed = await result(page, original + sent);
    assert.equal(desk.session.mode, 'done', desk.session.error);
    assert.deepEqual(desk.session.rows, expected);
    assert.ok(observed.frames > 0 && clicks >= 8, 'The task must stream real frames and exercise browser clicks.');
    assert.ok(observed.textExact && observed.blur === 0 && sent.length > 0, 'Typing interruption detected.');
    assert.equal(await page.locator('#download').isEnabled(), true);
    return {
      engine: desk.engine, startToTypingMs: Math.round(began - start), taskMs: Math.round(end - began),
      characters: sent.length, ...observed, clicks, checkedRows: desk.session.rows.length
    };
  } finally {
    await page?.close();
    await close();
  }
}

async function handoff() {
  const { url, desk, close } = await startDesk({ kind: 'mcp' });
  const session = desk.session;
  const address = new URL(url);
  const headers = { Authorization: 'Bearer ' + address.hash.slice(1), 'X-Viewer': 'evaluation-viewer',
    'Content-Type': 'application/json' };
  async function transfer(target) {
    const response = await fetch(address.origin + '/command', {
      method: 'POST', headers, body: JSON.stringify({
        command: 'control', target, id: session.id, epoch: session.epoch
      })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).state.mode, target);
  }
  try {
    const { revision } = await session.inspect();
    // Wait for an absent element so an operation is pending when the operator intervenes.
    const work = session.perform(revision, { type: 'click', ref: 'e999999' });
    const interrupted = assert.rejects(work, /Control changed/);
    await delay(60);
    const started = performance.now();
    await transfer('paused');
    const paused = performance.now();
    await interrupted;
    await transfer('human');
    const held = performance.now();
    await assert.rejects(session.inspect(), /unavailable/);
    await assert.rejects(session.picture(revision), /unavailable/);
    await assert.rejects(session.perform(revision, { type: 'press', key: 'Enter' }), /unavailable/);
    await transfer('running');
    await assert.rejects(session.perform(revision, { type: 'press', key: 'Enter' }), /Stale/);
    const after = await session.inspect();
    assert.ok(after.tree.includes('Kitpick'));
    return {
      pauseMs: Math.round(paused - started), takeoverFromPauseMs: Math.round(held - paused),
      rejectedWhileHeld: 3, rejectedStale: 1, observedAfter: true
    };
  } finally {
    await close();
  }
}

const results = {
  date: new Date().toISOString(), platform: process.platform, arch: process.arch, node: process.version,
  pace, runs, sandbox: process.env.SPAREMOUSE_NO_SANDBOX !== '1', trials: []
};
const browser = await viewer();
try {
  results.viewerVersion = browser.version();
  results.negativeControl = await typing(browser, true);
  for (let index = 1; index <= runs; index++) {
    const trial = { index };
    results.trials.push(trial);
    try {
      trial.typing = await typing(browser);
      trial.handoff = await handoff();
      trial.passed = true;
    } catch (error) {
      trial.passed = false;
      trial.error = error.message.split('\n')[0];
      process.exitCode = 1;
    }
    console.log(JSON.stringify(trial));
  }
} finally {
  await browser.close();
}
results.passed = results.trials.filter(row => row.passed).length;
if (values.json) await writeFile(values.json, JSON.stringify(results, null, 2) + '\n');
console.log(results.passed + '/' + runs + ' passed. The editor used synthetic keyboard events in a separate headless browser.');
