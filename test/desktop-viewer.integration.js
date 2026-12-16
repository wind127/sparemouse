// On a Linux runner, exercise the operator toolbar against a real native window.
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startDesk } from '../src/server.js';
import { viewer, connect } from '../scripts/viewer.js';

async function saveAs(page, button, filename) {
  const pending = page.waitForEvent('download', { timeout: 15_000 });
  await page.click(button);
  const download = await pending;
  assert.equal(download.suggestedFilename(), filename);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

test('the viewer downloads saved notes and a spreadsheet from the private desktop', {
  skip: process.platform !== 'linux' && 'Requires a Linux Docker runner', timeout: 100_000
}, async t => {
  const { desk, url, close } = await startDesk({ kind: 'mcp', desktop: true, name: 'Release desk' });
  let browser;
  // A rejection from one test hook prevents later hooks from running.
  t.after(async () => {
    try { await browser?.close(); }
    finally { await close(); }
  });
  browser = await viewer();
  const page = await connect(browser, url, { width: 1260, height: 880 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const session = desk.session;
  const text = [
    'Daybreak 1.0   /   Release checklist', '',
    'Ready for review', '  [x] Verify dark mode', '  [x] Check the new project form',
    '  [x] Update the keyboard shortcuts', '',
    'Before release', '  [ ] Review the Chinese onboarding copy', '  [ ] Confirm the changelog', '',
    '交接记录', '  请检查新用户引导中的快捷键。'
  ].join('\n');
  for (const action of [{ type: 'type', text }, { type: 'press', key: 'ControlOrMeta+S' }]) {
    await session.perform((await session.inspect()).revision, action);
  }
  await session.requestHelp((await session.inspect()).revision, 'Review the release checklist and save your edits.');
  await page.click('#take');
  await page.waitForSelector('#native:visible');
  await page.click('button[data-ref=e1]');
  await page.waitForFunction(() => document.activeElement?.id === 'keyboard');
  const initial = await saveAs(page, '#export-notes', 'Notes.txt');
  assert.equal(initial, text);
  const edited = text + '\n  Reviewed by the design team.';
  await page.focus('#keyboard');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(edited);
  await page.click('#native-save');
  assert.equal(await saveAs(page, '#export-notes', 'Notes.txt'), edited);
  await mkdir('.work', { recursive: true });
  // Give a changed native frame one poll interval to arrive in the viewer.
  await page.waitForTimeout(550);
  await page.screenshot({ path: '.work/viewer.jpg', quality: 94, fullPage: true });

  await page.click('button[data-ref=e2]');
  await page.keyboard.insertText('Roadmap');
  await page.click('#native-save');
  const csv = await saveAs(page, '#export-sheet', 'Sheet.csv');
  assert.match(csv, /^\uFEFF"Roadmap"/);
  await page.click('#resume');
  await page.fill('#note', 'Files saved');
  await page.click('#return');
  await page.waitForSelector('#pause-task:visible');
  assert.equal(await page.isVisible('#native'), false);
  assert.equal((await session.inspect()).note, 'Files saved');
  assert.deepEqual(errors, []);
});
