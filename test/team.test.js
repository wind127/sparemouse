import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { Team } from '../src/team.js';
import { Session } from '../src/session.js';
import { startDesk } from '../src/server.js';

async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await delay(10);
  }
  assert.fail('Expected a change in the task queue.');
}

function fixture(t, jobs = 2) {
  const visits = [];
  const closed = [];
  const team = new Team({ jobs, discover: async () => [], async launch({ pages }) {
    const [url] = pages;
    const gate = Promise.withResolvers();
    const browser = {
      async act(action) {
        if (action.type === 'goto') {
          visits.push({ url, ...gate });
          return { url, status: await gate.promise };
        }
        return { url, title: '=2+2', heading: 'Public heading', description: 'Description' };
      },
      async close() { closed.push(url); gate.resolve(200); }
    };
    const session = new Session({ kind: 'links', browser, origins: [], pace: 0 });
    return { desk: { session, frame: Buffer.from('demo') }, url: 'unused', close: () => session.close() };
  } });
  team.start('http://127.0.0.1:5099');
  t.after(async () => { for (const visit of visits) visit.resolve(200); await team.close(); });
  return { team, visits, closed, states: async () => (await team.view()).tasks.map(item => item.state) };
}
const links = (...urls) => ({ action: 'add', kind: 'links', urls: urls.map(url => 'https://example.org/' + url) });

test('one queue respects the cap, holds new starts, and never replays a cancelled item', async t => {
  const { team, visits, closed, states } = fixture(t);
  await team.command({ action: 'pause' });
  const { ids } = await team.command(links('a', 'b', 'c', 'd'));
  assert.deepEqual(await states(), Array(4).fill('queued'));
  await team.command({ action: 'cancel', id: ids[2] });
  await team.command({ action: 'resume' });
  await until(() => visits.length === 2);
  await team.command({ action: 'pause' });
  visits[1].resolve(503);
  await until(async () => (await states())[1] === 'failed');
  assert.equal(closed.length, 1);
  assert.equal(visits.length, 2);
  await assert.rejects(team.command({ action: 'csv' }), /all link tasks/);
  await team.command({ action: 'resume' });
  await until(() => visits.length === 3);
  assert.deepEqual(visits.map(v => v.url.at(-1)), ['a', 'b', 'd']);
  visits[2].resolve(200);
  visits[0].resolve(200);
  await until(() => closed.length === 3);
  assert.deepEqual(await states(), ['done', 'failed', 'cancelled', 'done']);
  const { csv } = await team.command({ action: 'csv' });
  assert.ok(csv.includes('HTTP 503'));
  assert.ok(csv.includes("'=2+2"));
  assert.equal(csv.includes('example.org/c'), false);
  assert.ok(csv.indexOf('example.org/a') < csv.indexOf('example.org/d'));
  const stale = { action: 'clear', lastId: ids.at(-1) };
  await team.command({ action: 'pause' });
  const followup = await team.command(links('e'));
  await assert.rejects(team.command(stale), /remaining work/);
  await team.command({ action: 'cancel', id: followup.ids[0] });
  await assert.rejects(team.command(stale), /queue changed/);
  assert.equal((await states()).length, 5);
  await team.command({ action: 'clear', lastId: followup.ids[0] });
  assert.deepEqual(await states(), []);
});

test('validate an entire batch before enqueuing, with no self-targeting or unknown workers', async t => {
  const { team, states } = fixture(t);
  for (const invalid of [
    { action: 'add', kind: 'links', urls: ['https://example.org/', 'file:///'] },
    { action: 'add', kind: 'links', urls: ['http://127.0.0.1:5099/'] },
    { action: 'add', kind: 'agent', workerId: 'unknown', title: 'Do work', instructions: 'Read.' },
    { action: 'add', kind: 'merge' }, { action: 'limit', limit: 5 }, { action: 'limit', limit: '1' }
  ]) await assert.rejects(team.command(invalid));
  assert.deepEqual(await states(), []);
  await team.command({ action: 'pause' });
  const { ids } = await team.command({ action: 'add', kind: 'demo' });
  await team.command({ action: 'cancel', id: ids[0] });
  assert.deepEqual(await states(), ['cancelled', 'queued', 'blocked']);
});

test('active cancellation closes only the owned workspace and releases its slot', async t => {
  const { team, visits, closed, states } = fixture(t, 1);
  const { ids } = await team.command(links('a', 'b'));
  await until(() => visits.length === 1);
  const { epoch } = (await team.view()).tasks[0];
  await assert.rejects(team.command({ action: 'cancel', id: ids[0], epoch: epoch - 1 }), /Control changed/);
  assert.equal(closed.length, 0);
  await team.command({ action: 'cancel', id: ids[0], epoch });
  await until(() => visits.length === 2);
  assert.equal(closed.length, 1);
  await team.close();
  assert.deepEqual(await states(), ['cancelled', 'cancelled']);
  assert.equal(closed.length, 2);
  await assert.rejects(team.command(links('c')));
});

test('parallel link browsers use separate cookies and preserve one failed source in the CSV', { timeout: 55_000 }, async t => {
  const expected = {
    '/a': undefined, '/b': undefined, '/a/ready': 'a=1', '/b/ready': 'b=1', '/': 'a=1', '/missing': 'b=1',
  };
  const ready = new Map();
  const seen = [];
  const site = createServer((req, res) => {
    const path = req.url;
    if (path === '/favicon.ico') return res.writeHead(204).end();
    if (!Object.hasOwn(expected, path)) {
      seen.push('unexpected path');
      return res.writeHead(404).end();
    }
    seen.push(req.headers.cookie === expected[path] ? path : 'wrong cookie on ' + path);
    if (path === '/a' || path === '/b') {
      return res.writeHead(302, { Location: path + '/ready', 'Set-Cookie': path.slice(1) + '=1; Path=/' }).end();
    }
    // Both browsers must send their own cookie before either makes its final request.
    if (path.endsWith('/ready')) {
      if (ready.has(path)) return res.writeHead(409).end();
      ready.set(path, res);
      if (ready.size === 2) {
        ready.get('/a/ready').writeHead(302, { Location: '/' }).end();
        ready.get('/b/ready').writeHead(302, { Location: '/missing' }).end();
      }
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (path === '/missing') return res.writeHead(404).end('<title>Missing</title>');
    res.end('<title>Blue</title><h1>蓝色</h1><meta name="description" content="Indigo">');
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => { site.close(); site.closeAllConnections(); });
  const source = 'http://127.0.0.1:' + site.address().port;
  const { team, close } = await startDesk({ kind: 'team', jobs: 2, pace: .1 });
  t.after(close);
  await team.command({ action: 'add', kind: 'links', urls: [source + '/a', source + '/b'] });
  const deadline = Date.now() + 40_000;
  while ((await team.view()).tasks.some(row => !row.endedAt) && Date.now() < deadline) await delay(75);
  const { tasks } = await team.view();
  // Distinguish an actual 404 from a browser failure without logging raw errors or private links.
  const summary = tasks.map(({ state, rowCount, issue }) => [
    state, rowCount, !issue || issue === 'Failed: HTTP 404' ? issue :
      issue.match(/ERR_[A-Z0-9_]+|Could not start a headless browser|Workspace unavailable|timed out/)?.[0] ?? 'other error',
  ]);
  assert.deepEqual(summary, [['done', 1, ''], ['failed', 1, 'Failed: HTTP 404']]);
  assert.ok(tasks[0].result === 'Blue\n蓝色\nIndigo', 'Unexpected metadata on the first page');
  assert.deepEqual(seen.sort(), Object.keys(expected).sort());
  const { csv } = await team.command({ action: 'csv' });
  const expectedCsv = '\uFEFF"Source","Final URL","Title","Heading","Description","Status"\r\n' +
    `"${source}/a","${source}/","Blue","蓝色","Indigo","OK"\r\n` +
    `"${source}/b","","","","","Failed: HTTP 404"\r\n`;
  assert.ok(csv === expectedCsv, 'Unexpected CSV contents or source order');
});
