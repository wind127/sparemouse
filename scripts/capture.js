// Capture the running viewer, including the real remote document and pointer events.
// npm ci && node scripts/capture.js    (ffmpeg must be on PATH or set FFMPEG)
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { viewer, connect } from './viewer.js';
import { startDesk } from '../src/server.js';

const ffmpeg = process.env.FFMPEG || 'ffmpeg';
const [locale = 'en-US'] = process.argv.slice(2);
if (!['en-US', 'zh-CN'].includes(locale)) throw new Error('Use node scripts/capture.js [en-US|zh-CN]');
const fps = 12;
const size = { width: 1260, height: 808 };
const code = 'function ship(plan) {\n  return plan.tasks.map(task =>\n    "Ready · " + task\n  );\n}\n\nship(release);';
await mkdir('.work', { recursive: true });
const directory = await mkdtemp('.work/capture-');
const { url, desk, close } = await startDesk({ pace: 0.64 });
const browser = await viewer();
let stop = false;
let capture;
try {
  const page = await connect(browser, url, size, locale);
  assert.equal(await page.locator('html').getAttribute('lang'), locale === 'zh-CN' ? 'zh-CN' : 'en');
  await page.click('#start');
  const box = await page.locator('#edit').boundingBox();
  const pointer = (x, y) => page.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await pointer(.75, .58);
  await page.waitForSelector('#theirs:visible');
  const began = performance.now();
  capture = (async () => {
    let i = 0;
    while (!stop) {
      await page.screenshot({ path: join(directory, String(i).padStart(4, '0') + '.png') });
      i++;
      await delay(Math.max(0, began + i * 1000 / fps - performance.now()));
    }
    console.log('Recorded ' + i + ' frames in ' + Math.round(performance.now() - began) + ' ms.');
  })();
  const motion = (async () => {
    for (let i = 0; i < 150; i++) {
      const t = i / 149;
      await pointer(.735 + .12 * Math.sin(3.5 * Math.PI * t), .55 + .29 * t - .055 * Math.sin(4 * Math.PI * t));
      await delay(75);
    }
  })();
  for (const char of code) {
    if (char === '\n') await page.keyboard.press('Enter');
    else await page.keyboard.type(char);
    await delay(char === '\n' ? 180 : 103);
  }
  await motion;
  await page.waitForSelector('#download:visible');
  assert.ok((await page.inputValue('#draft')).endsWith(code));
  assert.equal(desk.session.rows.length, 3);
  await delay(1550);
} finally {
  stop = true;
  await capture;
  await browser.close();
  await close();
}

function encode(args, filename) {
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-n', '-framerate', String(fps),
    '-i', join(directory, '%04d.png'), ...args, join(directory, filename)], { stdio: 'inherit' });
}
encode(['-vf', 'scale=1080:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
  '-loop', '0'], 'demo.gif');
encode(['-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], 'demo.mp4');
console.log(directory);
