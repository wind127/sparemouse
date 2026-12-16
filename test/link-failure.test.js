import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Session } from '../src/session.js';
import { Team } from '../src/team.js';

const root = 'https://example.test/';
const privateDetail = 'C:\\private\\profile https://private.test/?token=hidden';
const header = '\uFEFF"Source","Final URL","Title","Heading","Description","Status"\r\n';

function queue(t, launch, jobs = 2) {
  const team = new Team({ jobs, launch, discover: async () => [] });
  team.start('http://127.0.0.1:5040');
  t.after(() => team.close());
  return team;
}

async function finished(team) {
  for (let i = 0; i < 200; i++) {
    const { tasks } = await team.view();
    if (tasks.every(task => task.endedAt)) return tasks;
    await delay(5);
  }
  assert.fail('Link queue did not settle.');
}

test('failed links keep one safe row in input order, even when browser cleanup fails', async t => {
  const starts = [], visits = [];
  const team = queue(t, async ({ pages: [url] }) => {
    starts.push(url);
    if (url === root + 'startup') throw new Error(privateDetail);
    const browser = {
      async act({ type }) {
        if (type === 'read') return { url, title: 'Blue', heading: 'Sky', description: 'Clear' };
        visits.push(url);
        if (url === root + 'crash') {
          session.fail(new Error('Tab crashed.'));
          throw new Error(privateDetail);
        }
        if (url === root + 'exception') throw new Error(privateDetail);
        return { url, status: url === root + 'missing' ? 404 : 200 };
      },
      async close() { throw new Error('Cleanup failed. ' + privateDetail); }
    };
    const session = new Session({ kind: 'links', browser, origins: [], pace: 0 });
    return { desk: { session }, close: () => session.close() };
  });
  const urls = ['startup', 'ok', 'missing', 'crash', 'exception'].map(path => root + path);
  const { ids } = await team.command({ action: 'add', kind: 'links', urls });
  const tasks = await finished(team);
  assert.deepEqual(starts, urls);
  assert.deepEqual(visits, urls.slice(1));
  assert.deepEqual(tasks.map(t => t.state), ['failed', 'done', 'failed', 'failed', 'failed']);
  assert.equal(tasks[1].result, 'Blue\nSky\nClear');
  assert.match(tasks[1].issue, /closed/);
  assert.equal(tasks[2].issue, 'Failed: HTTP 404');
  assert.equal(tasks[3].issue, 'Tab crashed.');
  const rows = [
    '"https://example.test/startup","","","","","Failed: Browser did not start"\r\n',
    '"https://example.test/ok","https://example.test/ok","Blue","Sky","Clear","OK"\r\n',
    '"https://example.test/missing","","","","","Failed: HTTP 404"\r\n',
    '"https://example.test/crash","","","","","Failed: Browser stopped before capture"\r\n',
    '"https://example.test/exception","","","","","Failed: Page could not be collected"\r\n'
  ];
  assert.equal((await team.command({ action: 'csv' })).csv, header + rows.join(''));
  for (const [i, id] of ids.entries()) {
    assert.equal(tasks[i].rowCount, 1);
    assert.equal((await team.command({ action: 'csv', id })).csv, header + rows[i]);
  }
});

test('an old link sheet cannot export a replacement batch with the same number of rows', async t => {
  const team = queue(t, async () => { throw new Error(privateDetail); });
  const add = async url => {
    const { ids } = await team.command({ action: 'add', kind: 'links', urls: [url] });
    await finished(team);
    return ids[0];
  };
  const old = await add(root + 'first');
  await team.command({ action: 'clear', lastId: old });
  const current = await add(root + 'second');
  await assert.rejects(team.command({ action: 'csv', lastLinkId: old }), /link list changed/);
  await team.command({ action: 'pause' });
  await team.command({ action: 'add', kind: 'demo' });
  const { csv } = await team.command({ action: 'csv', lastLinkId: current });
  assert.equal(csv, header + '"https://example.test/second","","","","","Failed: Browser did not start"\r\n');
});

test('cancelling during launch or while queued never creates a failure row', async t => {
  const launch = Promise.withResolvers();
  const team = queue(t, () => launch.promise, 1);
  const { ids } = await team.command({ action: 'add', kind: 'links', urls: [root, root + 'queued'] });
  for (const id of ids) await team.command({ action: 'cancel', id });
  launch.reject(new Error(privateDetail));
  assert.deepEqual((await finished(team)).map(t => [t.state, t.rowCount]), [['cancelled', 0], ['cancelled', 0]]);
  await assert.rejects(team.command({ action: 'csv' }), /No rows/);
});

test('cancelling a failed link during cleanup excludes even its pending HTTP row', async t => {
  const cleaning = Promise.withResolvers(), release = Promise.withResolvers();
  const browser = {
    async act() { return { url: root, status: 503 }; },
    async close() { cleaning.resolve(); await release.promise; }
  };
  const session = new Session({ kind: 'links', browser, origins: [] });
  const team = queue(t, async () => ({ desk: { session }, close: () => session.close() }));
  const { ids: [id] } = await team.command({ action: 'add', kind: 'links', urls: [root] });
  await cleaning.promise;
  try { await team.command({ action: 'cancel', id, epoch: session.epoch }); }
  finally { release.reject(new Error(privateDetail)); }
  const [task] = await finished(team);
  assert.equal(task.state, 'cancelled');
  assert.equal(task.issue, 'Cancelled. Check that the browser closed.');
  assert.equal(task.rowCount, 0);
  await assert.rejects(team.command({ action: 'csv', id }), /No rows/);
});

test('the first session failure survives later errors without changing the control epoch again', () => {
  const session = new Session({ kind: 'links', origins: [] });
  session.fail(new Error('Browser disconnected.'));
  const epoch = session.epoch;
  session.fail(new Error('The tab closed.'));
  assert.equal(session.error, 'Browser disconnected.');
  assert.equal(session.epoch, epoch);
});
