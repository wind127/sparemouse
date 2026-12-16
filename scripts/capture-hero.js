// Record a real demo in a tighter layout for GitHub. No live sites or model keys.
// Run node scripts/capture-hero.js en-US or zh-CN with ffmpeg on PATH (or set FFMPEG).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDesk } from '../src/server.js';
import { viewer } from './viewer.js';

const locale = process.argv[2] ?? 'en-US';
assert.ok(['en-US', 'zh-CN'].includes(locale));
const cn = locale === 'zh-CN';
const fps = 12;
const css = await readFile(new URL('./hero.css', import.meta.url), 'utf8');
const initial = '// Release checklist\nconst release = {\n  name: "Daybreak",\n  version: "1.0.0",\n};\n\n';
const code = 'function ship(app) {\n  return app.version;\n}\n\nship(release);';
await mkdir('.work', { recursive: true });
const folder = await mkdtemp('.work/hero-');
const service = await startDesk({ pace: .58 });
let browser, capture, done = false;
try {
  browser = await viewer();
  const page = await browser.newPage({ locale, viewport: { width: 1280, height: 708 } });
  page.setDefaultTimeout(22_000);
  // Append styles only to this page. All interaction, streaming and status updates
  // use the same running application that ships in the release.
  await page.route('**/styles.css', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + '\n' + css });
  });
  await page.goto(service.url).catch(() => { throw new Error('Could not load the viewer.'); });
  await page.locator('#start').waitFor();
  await page.evaluate(({ cn, initial }) => {
    const titles = document.createElement('div');
    titles.className = 'pair';
    const labels = cn ? [['你继续', '写代码。'], ['SpareMouse ', '在填表。']] :
      [['You keep ', 'typing.'], ['SpareMouse ', 'fills the form.']];
    for (const [lead, end] of labels) {
      const title = document.createElement('div');
      title.className = 'headline';
      title.innerHTML = '<svg><use href="#arrow"/></svg><div><span></span></div>';
      title.querySelector('span').textContent = lead;
      title.querySelector('div').append(end);
      titles.append(title);
    }
    document.querySelector('.pair').before(titles);
    const draft = document.querySelector('#draft');
    draft.value = initial;
    draft.dispatchEvent(new Event('input'));
    window.blurCount = 0;
    draft.addEventListener('blur', () => window.blurCount++);
  }, { cn, initial });
  await page.click('#start');
  const box = await page.locator('#edit').boundingBox();
  const point = (x, y) => page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await point(.70, .46);
  await page.waitForFunction(() => /Writing a note|正在填写/.test(document.querySelector('#step').innerText));
  await page.locator('#theirs').waitFor();
  await page.locator('#mine').waitFor();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight));
  // Start on an active frame so readers who disable animation still see both cursors.
  await page.keyboard.type(code.slice(0, 12), { delay: 76 });
  const start = performance.now();
  capture = (async () => {
    let frame = 0;
    while (!done) {
      await page.screenshot({ path: join(folder, String(frame++).padStart(4, '0') + '.png') });
      await delay(Math.max(0, start + frame * 1000 / fps - performance.now()));
    }
    console.log(frame + ' frames');
  })();
  const motion = (async () => {
    for (let i = 0; i < 83; i++) {
      const t = i / 82;
      await point(.70 + .08 * Math.sin(t * Math.PI * 3.3), .46 + .31 * t - .06 * Math.sin(t * Math.PI * 4));
      await delay(82);
    }
  })();
  for (const char of code.slice(12)) {
    if (char === '\n') await page.keyboard.press('Enter');
    else await page.keyboard.type(char);
    await delay(char === '\n' ? 162 : 115);
  }
  await motion;
  await page.locator('#download').waitFor();
  await delay(1350);
  assert.equal(await page.inputValue('#draft'), initial + code);
  assert.equal(await page.evaluate(() => window.blurCount), 0);
  assert.equal(service.desk.session.rows.length, 3);
  assert.equal(service.desk.session.rows.reduce((n, row) => n + Number(row['Monthly USD']), 0), 27);
} finally {
  done = true;
  try { await capture; }
  finally { await Promise.all([browser?.close(), service.close()]); }
}

function encode(file, ...args) {
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-n',
    '-framerate', String(fps), '-i', join(folder, '%04d.png'), ...args, join(folder, file)], { stdio: 'inherit' });
}
encode('hero.gif', '-vf', 'scale=1120:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0');
encode('hero.mp4', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
console.log(folder);
