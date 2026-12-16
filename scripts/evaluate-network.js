// Opt-in only. Uses the public TodoMVC example and writes two fixed, non-sensitive
// strings in a fresh browser. No credentials, real accounts or form submissions.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createBrowser } from '../src/browser.js';
import { Session } from '../src/session.js';
import pkg from '../package.json' with { type: 'json' };

const { values } = parseArgs({ options: { runs: { type: 'string', default: '3' }, json: { type: 'string' } } });
const runs = Number(values.runs);
const proxy = process.env.SPAREMOUSE_HTTPS_PROXY;
const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(proxy || '')?.[1];
if (!port || Number(port) > 65535 || !Number.isInteger(runs) || runs < 1 || runs > 10) {
  throw new Error('Set SPAREMOUSE_HTTPS_PROXY to a trusted HTTP loopback proxy and use --runs 1..10.');
}

const origin = 'https://demo.playwright.dev';
const url = origin + '/todomvc/';
const items = ['核对演示表格', '保存交接记录'];
const report = { date: new Date().toISOString(), platform: process.platform, arch: process.arch,
  node: process.version, version: pkg.version, url, runs, trials: [] };

async function probe(route) {
  if (route === 'direct') delete process.env.SPAREMOUSE_HTTPS_PROXY;
  else process.env.SPAREMOUSE_HTTPS_PROXY = proxy;
  const browser = await createBrowser({ origins: [origin] });
  const session = new Session({ kind: 'mcp', browser, origins: [origin] });
  const result = { route, engine: browser.name, passed: false };
  try {
    let snapshot = await session.inspect();
    async function step(action) {
      await session.perform(snapshot.revision, action);
      snapshot = await session.inspect();
    }
    const start = performance.now();
    try {
      await step({ type: 'goto', url });
    } finally {
      result.navigationMs = Math.round(performance.now() - start);
    }
    assert.ok(snapshot.title.includes('TodoMVC'));
    for (const item of items) {
      const ref = snapshot.tree.match(/textbox[^\n]*?ref=((?:f\d+)?e\d+)/)?.[1];
      assert.ok(ref);
      await step({ type: 'fill', ref, text: item });
      await step({ type: 'press', key: 'Enter' });
    }
    assert.ok(items.every(item => snapshot.tree.includes(item)));
    assert.ok(snapshot.tree.includes('2 items') || (snapshot.tree.match(/checkbox/g) || []).length >= 2);
    result.passed = true;
    result.items = 2;
  } catch (error) {
    result.failure = /timed out|timeout/i.test(error.message)
      ? 'timeout' : error.code === 'ERR_ASSERTION' ? 'unexpected page or item count' : 'page operation failed';
  } finally {
    await session.close();
  }
  return result;
}

try {
  for (let i = 0; i < runs; i++) {
    for (const route of i % 2 ? ['direct', 'proxy'] : ['proxy', 'direct']) {
      const result = await probe(route);
      report.trials.push(result);
      console.log(JSON.stringify(result));
    }
  }
} finally {
  process.env.SPAREMOUSE_HTTPS_PROXY = proxy;
}
if (values.json) await writeFile(values.json, JSON.stringify(report, null, 2) + '\n');
if (report.trials.some(item => item.route === 'proxy' && !item.passed)) process.exitCode = 1;
