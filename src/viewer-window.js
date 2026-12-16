import { chromium } from 'playwright-core';
import { withManagedShutdown } from './browser.js';
import { running } from './discovery.js';
import { startDesk } from './server.js';

const titles = { demo: 'Demo', team: 'Team queue', board: 'Workspace board' };
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const retry = 'Could not open the viewer. Use a desktop with Edge, Chrome or full Chromium, or retry the command without --open.';

export function viewerOptions(argv) {
  const [kind, ...args] = argv;
  if (kind === '--open' && !args.length) return { kind: 'demo' };
  if (['demo', 'board'].includes(kind) && args.length === 1 && args[0] === '--open') return { kind };
  if (kind === 'team' && (args[0] === '--open' || args.at(-1) === '--open')) {
    const jobs = args[0] === '--open' ? args.slice(1) : args.slice(0, -1);
    if (!jobs.length) return { kind, jobs: 2 };
    if (jobs.length === 2 && jobs[0] === '--jobs' && /^[1-4]$/.test(jobs[1])) return { kind, jobs: Number(jobs[1]) };
  }
  throw new Error('Use --open once with demo, board or team [--jobs 1..4].');
}

function address(url) {
  if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[0-9a-f]{64}$/.test(url)) throw new Error(retry);
  const parsed = URL.parse(url);
  if (!parsed || parsed.href !== url) throw new Error(retry);
  return parsed;
}

async function launchWindow(launch, stopped) {
  const executablePath = process.env.SPAREMOUSE_EXECUTABLE_PATH;
  const choices = executablePath && !/headless[-_]?shell/i.test(executablePath)
    ? [{ executablePath }] : [{ channel: 'msedge' }, { channel: 'chrome' }, {}];
  for (const choice of choices) {
    if (stopped()) return;
    try {
      return await launch({
        ...choice, headless: false, viewport: null, serviceWorkers: 'block', timeout: 15_000,
        chromiumSandbox: process.env.SPAREMOUSE_NO_SANDBOX !== '1',
        handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
        args: ['--proxy-server=http://blocked.invalid:1', '--host-resolver-rules=MAP blocked.invalid ~NOTFOUND']
      });
    } catch { /* Another installed browser may be available. */ }
  }
  throw new Error(retry);
}

async function load(page, url) {
  const { origin, hash } = address(url);
  const root = origin + '/';
  await page.route('**/*', async route => {
    const request = route.request();
    const target = URL.parse(request.url());
    if (target?.origin !== origin) return route.abort();
    if (!request.isNavigationRequest()) return route.continue();
    if (target.href !== root || request.method() !== 'GET') return route.abort();
    // Never follow a redirect with the viewer's credentials.
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 10_000 });
      if (response.status() === 200) return await route.fulfill({ response });
    } catch { /* The workspace may already have closed. */ }
    await route.abort().catch(() => {});
  });
  // Use the viewer's normal tab-local reload mechanism. The secret never enters
  // the address bar, navigation history, browser command line or an opener tab.
  await page.addInitScript(({ origin, token }) => {
    if (location.origin !== origin || window !== top) return;
    sessionStorage.setItem('sparemouse', token);
    window.spareMouseViewer = true;
    window.open = link => {
      if (typeof link === 'string' && window.openWorkspace) void window.openWorkspace(link).catch(() => {});
      return null;
    };
  }, { origin, token: hash.slice(1) });
  const response = await page.goto(root, { waitUntil: 'domcontentloaded', timeout: 15_000 });
  if (!response?.ok() || page.url() !== root) throw new Error(retry);
}

async function prepare(context, page, service, kind) {
  // Let Chromium handle the user's downloads normally, outside the temporary profile.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
  await context.route('**/*', route => route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  if (kind !== 'demo') {
    await page.exposeBinding('openWorkspace', async ({ frame }, link) => {
      if (frame !== page.mainFrame() || page.url() !== address(service.url).origin + '/') return;
      let child;
      try {
        address(link);
        if (kind === 'team') {
          const { workers, tasks } = await service.team.view();
          if (![...workers, ...tasks].some(item => item.link === link)) return;
        } else if (!(await running()).some(item => item.url === link)) return;
        child = await context.newPage();
        await load(child, link);
      } catch { await child?.close().catch(() => {}); }
    });
  }
  await load(page, service.url);
  if (kind === 'demo') {
    await page.waitForFunction(() => document.querySelector('#live')?.naturalWidth === 960, null, { timeout: 15_000 });
  } else {
    const selector = kind === 'team' ? '#layout' : '#empty-board, #sessions article';
    await page.locator(selector).first().waitFor({ timeout: 15_000 });
  }
}

export async function openViewer(options, {
  start = startDesk, launch = settings => chromium.launchPersistentContext('', settings),
  events = process, print = console.log,
} = {}) {
  let service, context, stopping = false;
  const done = Promise.withResolvers();
  const stop = () => { stopping = true; done.resolve(); };
  for (const signal of signals) events.on(signal, stop);
  try {
    service = await withManagedShutdown(() => start(options));
    if (stopping) return;
    address(service.url);
    context = await launchWindow(launch, () => stopping);
    if (stopping) return;
    context.once('close', done.resolve);
    const page = context.pages()[0] ?? await context.newPage();
    page.once('close', done.resolve);
    await Promise.race([prepare(context, page, service, options.kind), done.promise]);
    if (stopping) return;
    if (page.isClosed()) throw new Error(retry);
    print('SpareMouse · ' + titles[options.kind] + ' window opened.\n' +
      'Save results before closing the main window or pressing Ctrl+C.');
    await done.promise;
  } catch {
    if (!stopping) throw new Error(retry);
  } finally {
    // Closing the last Linux window can disconnect Chromium during context.close().
    // This process owns the entire viewer browser. Its close handles a concurrent exit.
    const viewer = context?.browser() ?? context;
    const results = await Promise.allSettled([viewer, service].map(async resource => resource?.close()));
    for (const signal of signals) events.off(signal, stop);
    if (results.some(result => result.status === 'rejected')) throw new Error('Check that SpareMouse and its viewer closed.');
  }
}
