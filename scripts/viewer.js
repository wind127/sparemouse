import { chromium } from 'playwright-core';

// Use a separate browser process for the person at the keyboard.
export async function viewer() {
  const executablePath = process.env.SPAREMOUSE_EXECUTABLE_PATH;
  const options = executablePath ? [{ executablePath }] : [{}, { channel: 'msedge' }, { channel: 'chrome' }];
  let last;
  for (const choice of options) {
    try {
      return await chromium.launch({
        ...choice, headless: true, chromiumSandbox: process.env.SPAREMOUSE_NO_SANDBOX !== '1'
      });
    } catch (error) { last = error; }
  }
  throw last;
}

export async function connect(browser, url, viewport = { width: 1280, height: 800 }, locale = 'en-US') {
  const page = await browser.newPage({ viewport, locale });
  page.setDefaultTimeout(15_000);
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#live').naturalWidth === 960);
  return page;
}
