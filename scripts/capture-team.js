// Record actual queue frames in a private runtime directory. No user sessions or browser links.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDesk } from '../src/server.js';
import { viewer } from './viewer.js';

const [locale = 'en-US'] = process.argv.slice(2);
if (!['en-US', 'zh-CN'].includes(locale)) throw new Error('Choose en-US or zh-CN.');
await mkdir('.work', { recursive: true });
const path = await mkdtemp('.work/team-capture-');
process.env.SPAREMOUSE_RUNTIME_DIR = join(path, 'empty');
const { url, close } = await startDesk({ kind: 'team', jobs: 2, pace: .65 });
const browser = await viewer();
const fps = 5;
try {
  const page = await browser.newPage({ locale, viewport: { width: 1376, height: 830 } });
  page.setDefaultTimeout(30_000);
  await page.goto(url);
  await page.click('#try');
  await page.mouse.move(10, 10);
  await page.waitForFunction(() => document.querySelectorAll('.pointer:not([hidden])').length === 2);
  let index = 0;
  let ending;
  const start = performance.now();
  for (;;) {
    const elapsed = performance.now() - start;
    if (elapsed > 60_000) throw new Error('Demo did not finish.');
    if (await page.locator('#shortlist').isVisible()) {
      ending ??= performance.now();
      if (performance.now() - ending >= 2200) break;
    }
    if (index === 22) await page.screenshot({ path: join(path, 'team.png') });
    await page.screenshot({ path: join(path, String(index++).padStart(4, '0') + '.png') });
    await delay(Math.max(0, start + index * 1000 / fps - performance.now()));
  }
  assert.equal(await page.locator('#shortlist tbody tr').count(), 5);
  assert.equal(await page.locator('#shortlist tfoot td').innerText(), '$45');
  assert.ok(await page.evaluate(() => document.querySelector('footer').getBoundingClientRect().bottom <= innerHeight));
  await page.screenshot({ path: join(path, 'result.png') });
  console.log(index + ' frames · ' + locale);
} finally {
  await browser.close();
  await close();
}

function encode(args, file) {
  execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-n', '-hide_banner', '-loglevel', 'error', '-threads', '2', '-framerate', '8',
    '-i', join(path, '%04d.png'), '-filter_threads', '2', ...args, join(path, file)
  ], { windowsHide: true, stdio: 'inherit' });
}
encode(['-vf', 'scale=1080:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
  '-loop', '0'], 'team.gif');
encode(['-c:v', 'libx264', '-threads', '2', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], 'team.mp4');
console.log(path);
