import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { promisify } from 'node:util';
import { permissions } from '../src/permissions.js';
import { startDesk } from '../src/server.js';
import { nativeFixture } from './windows-fixture.js';

test('CLI documents Direct only and rejects invalid mode combinations before startup', async () => {
  const run = args => promisify(execFile)(process.execPath, ['bin/sparemouse.js', ...args.split(' ')],
    { windowsHide: true, timeout: 6000 });
  const { stdout } = await run('--help');
  assert.doesNotMatch(stdout, /--mode strict/i);
  assert.match(stdout, /mcp --windows.*Direct.*Cua Driver/i);
  await assert.rejects(run('mcp --mode strict --windows'), error =>
    error.code === 1 && /Direct only/i.test(error.stderr) && /focus/.test(error.stderr));
  for (const args of ['mcp --windows --mode', 'mcp --mode --windows', 'mcp --mode direct',
    'mcp --mode fast --windows', 'mcp --windows --mode direct --mode direct',
    'mcp --mode strict --windows --mode direct', 'team --mode direct', 'collect --mode direct',
    '--version --mode direct', '--help --mode=direct', 'board --mode direct', 'mcp --mode direct --windows --open',
    'mcp --windows --mode direct --desktop', 'mcp --worker --mode direct --windows',
    'mcp --allow https://example.org --mode direct --windows']) {
    await assert.rejects(run(args), error => error.code === 1 && /--mode|--open|Windows/.test(error.stderr), args);
  }
});

test('both CLI spellings use Direct with independent grants and no strategy switch', async t => {
  const plain = permissions(['--windows']);
  assert.deepEqual(permissions(['--mode', 'direct', '--windows']), plain);
  const named = permissions(['--name', 'Win', '--mode', 'direct', '--windows']);
  assert.deepEqual(permissions(['--windows', '--mode', 'direct', '--name', 'Win']), named);
  await Promise.all([plain, named].map(async (options, i) => {
    const service = await startDesk({ kind: 'mcp', ...options, openWindows: nativeFixture().open });
    t.after(service.close);
    const { session } = service.desk;
    const { origin, hash } = new URL(service.url);
    const headers = { Authorization: 'Bearer ' + hash.slice(1), 'X-Viewer': 'windows-mode-test' };
    const preview = async () => (await fetch(origin + '/preview', { headers })).json();
    assert.equal(session.status().windowsMode, 'direct');
    assert.equal((await preview()).windowsMode, 'direct');
    const body = { id: session.id, epoch: session.epoch, command: 'authorize',
      key: 'secret-choice', write: !!i, screen: !i };
    await assert.rejects(service.desk.command({ ...body, windowsMode: 'strict' }), /mode/i);
    await assert.rejects(service.desk.command({ ...body, mode: 'running' }), /mode/i);
    await service.desk.command(body);
    assert.equal(service.desk.view().windowsMode, 'direct');
    const running = await preview();
    assert.equal(running.windowsMode, 'direct');
    assert.equal(running.mode, 'running');
    assert.deepEqual(running.scope, { write: !!i, screen: !i });
    await session.control({ target: 'paused', epoch: session.epoch });
    const paused = await preview();
    assert.equal(paused.mode, 'paused');
    assert.deepEqual(paused.scope, running.scope);
    assert.equal(paused.image, '');
    assert.equal(paused.site, '');
    assert.doesNotMatch(JSON.stringify(paused), /Draft|Editor|secret-choice/);
  }));
});

test('an invalid Windows mode never opens the native driver', async () => {
  let opens = 0;
  const openWindows = () => { opens++; throw new Error('Unexpected launch'); };
  for (const windowsMode of [null, '', 'DIRECT', 'strict', 'fast']) {
    await assert.rejects(startDesk({ kind: 'mcp', windows: true, windowsMode, openWindows }), /--mode/);
  }
  assert.equal(opens, 0);
});
