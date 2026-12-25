#!/usr/bin/env node
import pkg from '../package.json' with { type: 'json' };
import { advertise, running } from '../src/discovery.js';
import { origin as parseOrigin } from '../src/browser-policy.js';

const usage = [
  'SpareMouse ' + pkg.version + '   One computer. Two cursors.',
  '',
  '  sparemouse                       Open a local demo and link sheet viewer',
  '  sparemouse --open                Open the demo in a temporary browser window',
  '  sparemouse mcp [--allow ORIGIN]  Serve one agent over stdio (repeat --allow)',
  '  sparemouse mcp --name "QA"       Name this agent for the workspace board',
  '  sparemouse mcp --desktop         Use a local Linux desktop image (requires Docker)',
  '  sparemouse mcp --windows         Request one existing Windows window (background only)',
  '  sparemouse mcp --worker --name QA  Accept assignments from a local team queue',
  '  sparemouse team [--jobs 2] [--open]  Schedule tasks in 1 to 4 parallel slots',
  '  sparemouse watch                 List private viewer links for running agents',
  '  sparemouse board [--open]        Monitor multiple MCP workspaces together',
  '  sparemouse collect URL [URL...]  Write a source sheet to stdout as CSV',
  '  sparemouse doctor                Check browser launch and offline interaction',
  '',
  'By default, follow the printed link. Use --open with demo, team or board for a private window.',
  'MCP defaults to the offline demo. Use exact origins such as https://example.org.',
  'See https://github.com/wind127/sparemouse for the guide.'
].join('\n');

function permissions(args) {
  const origins = new Set();
  let name = '';
  let desktop = false;
  let windows = false;
  let worker = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--windows') {
      if (windows) throw new Error('Use --windows once.');
      windows = true;
      continue;
    }
    if (args[i] === '--worker') {
      if (worker) throw new Error('Use --worker once.');
      worker = true;
      continue;
    }
    if (args[i] === '--desktop') {
      if (desktop) throw new Error('Use --desktop once.');
      desktop = true;
      continue;
    }
    if (args[i] === '--name') {
      const value = args[++i]?.trim();
      if (name || !value || value.startsWith('--') || !/^[\p{L}\p{N} _.-]{1,40}$/u.test(value)) {
        throw new Error('Give the workspace one short name using letters, numbers, spaces, _ . or -');
      }
      name = value;
      continue;
    }
    try {
      if (args[i] !== '--allow') throw new Error();
      origins.add(parseOrigin(args[++i]));
    } catch {
      throw new Error('Use --allow followed by an exact HTTP(S) origin, e.g. --allow https://example.org');
    }
  }
  if (desktop && origins.size) throw new Error('The Linux desktop is offline. Remove --allow.');
  return { pages: [...origins], name, desktop, worker, windows };
}

async function main([command = 'demo', ...args]) {
  if (command === '--open' || args.includes('--open')) {
    // Do not send authenticated viewer traffic to Playwright debug logs.
    delete process.env.DEBUG;
    delete process.env.PWDEBUG;
    const { openViewer, viewerOptions } = await import('../src/viewer-window.js');
    const options = viewerOptions([command, ...args]);
    if (process.env.SPAREMOUSE_NO_SANDBOX === '1') console.error('Warning: Chromium sandbox explicitly disabled.');
    return openViewer(options);
  }
  if (['--version', '-v'].includes(command)) return console.log(pkg.version);
  if (['--help', '-h', 'help'].includes(command)) return console.log(usage);
  if (command === 'team' && args.length === 1 && ['--help', '-h'].includes(args[0])) {
    return console.log('SpareMouse ' + pkg.version + '   Team queue\n\n' +
      '  sparemouse team [--jobs 1..4] [--open]  Default 2. Follow the private terminal link or use --open.\n' +
      '  sparemouse mcp --worker --name Scout  Register an opt-in worker in your MCP client.\n\n' +
      'Save results before stopping. Hold queue pauses new starts only.');
  }
  if (args.length && !['mcp', 'collect', 'team'].includes(command)) throw new Error(usage);
  if (command === 'watch') {
    const active = await running();
    if (!active.length) console.log('No active MCP workspace. Connect your agent first.');
    for (const { pid, url, name } of active) {
      console.log('MCP process ' + pid + (name ? ' [' + name + ']' : '') + '   ' + url);
    }
    return;
  }
  if (!['demo', 'doctor', 'collect', 'mcp', 'board', 'team'].includes(command)) throw new Error(usage);
  if (process.env.SPAREMOUSE_NO_SANDBOX === '1') console.error('Warning: Chromium sandbox explicitly disabled.');
  if (command === 'collect') {
    const { sources, collect, csv } = await import('../src/sheet.js');
    const { urls, origins } = sources(args);
    const { createBrowser } = await import('../src/browser.js');
    const { Session } = await import('../src/session.js');
    const session = new Session({ kind: 'links', origins, browser: await createBrowser({ origins }) });
    try {
      await session.run(collect(urls));
      if (session.error) throw new Error(session.error);
      process.stdout.write(csv(session.rows));
      if (session.rows.some(row => row.Status !== 'OK')) process.exitCode = 2;
    } finally {
      await session.close();
    }
    return;
  }
  const { startDesk } = await import('../src/server.js');
  const isMcp = command === 'mcp';
  if (command === 'team' && args.length && (args.length !== 2 || args[0] !== '--jobs' || !/^[1-4]$/.test(args[1]))) {
    throw new Error('Use team --jobs with a number from 1 to 4.');
  }
  const options = isMcp ? { kind: 'mcp', ...permissions(args) }
    : command === 'team' ? { kind: 'team', jobs: Number(args[1] || 2) }
    : { kind: command === 'board' ? 'board' : 'demo' };
  const { url, desk, inbox, close } = await startDesk(options);
  let dispose, stopping;
  const stop = () => stopping ??= (async () => {
    await dispose?.();
    await close();
  })();
  const shutdown = () => { void stop().then(() => process.exit(0), () => process.exit(1)); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    if (command === 'doctor') {
      if (desk.url !== 'https://demo.test/' || !desk.frame?.length) throw new Error('Offline preview failed.');
      console.log('SpareMouse ' + pkg.version + ' · Node ' + process.version + ' · ' + process.platform);
      console.log('Ready · ' + desk.engine + ' · local demo and 960 × 640 preview loaded.');
      await stop();
    } else if (isMcp) {
      const { serveMcp } = await import('../src/mcp.js');
      dispose = await advertise(url, desk.session.id, options.name, options.worker);
      console.error('SpareMouse is ready. Run sparemouse watch in a terminal for your private link.');
      await serveMcp(desk.session, stop, inbox);
    } else if (command === 'team') {
      console.log('\n  SpareMouse   Team queue · ' + options.jobs + ' slots\n\n  Private operator link\n  ' + url +
        '\n\n  Save results before pressing Ctrl+C. The queue lives in memory.\n');
    } else if (command === 'board') {
      console.log('\n  SpareMouse   Workspace board\n\n  Private link for all local agents\n  ' + url + '\n\n  Press Ctrl+C to close this board.\n');
    } else {
      console.log('\n  SpareMouse   ' + desk.engine + '\n\n  Open this private link\n  ' + url + '\n\n  Press Ctrl+C to close the disposable browser.\n');
    }
  } catch (error) {
    await stop();
    throw error;
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error('SpareMouse: ' + error.message);
  process.exitCode = 1;
});
