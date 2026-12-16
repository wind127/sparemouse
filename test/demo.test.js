import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtures, runDemo } from '../demo/index.js';
import { createBrowser } from '../src/browser.js';

test('Kitpick runs entirely in the offline browser', async t => {
  const browser = await createBrowser({ fixtures });
  t.after(() => browser.close());
  const { act, observe } = browser;
  const expected = [
    { Tool: 'Glyph', 'Monthly USD': 6, 'Use case': 'Draw SVG icons' },
    { Tool: 'Swatch', 'Monthly USD': 9, 'Use case': 'Build color palettes' },
    { Tool: 'Stacklet', 'Monthly USD': 12, 'Use case': 'Create mockups' },
  ];

  async function ref(label) {
    const { tree } = await observe();
    const line = tree.split('\n').find(line => line.includes(`"${label}"`));
    assert.ok(line, `Missing ${label}`);
    return line.match(/\[ref=([^\]]+)\]/)[1];
  }

  async function click(label) {
    await act({ type: 'click', ref: await ref(label) });
  }

  await t.test('filters, compares, types and verifies three rows in ascending price order', async () => {
    const rows = [];
    let elapsed = 0;
    const url = 'https://demo.test/';
    // Also exercise frame-prefixed refs on a repeat run from an open demo tab.
    await act({ type: 'goto', url });
    await click('Next page');
    await click('Add Orbit');
    await runDemo({
      act, observe, progress() {},
      wait: async ms => { elapsed += ms; },
      record: row => rows.push(row),
    });
    assert.deepEqual(rows, expected);
    assert.ok(elapsed >= 15_000 && elapsed < 22_000);
    const snapshot = await observe();
    assert.equal(snapshot.url, url);
    assert.match(snapshot.tree, /button "Design" \[pressed\]/);
    assert.match(snapshot.tree, /button "Under \$15" \[pressed\]/);
    assert.match(snapshot.tree, /heading "Shortlist 3"/);
    assert.match(snapshot.tree, /strong .*\$27/);
    assert.doesNotMatch(snapshot.tree, /Orbit/);
    for (const row of rows) assert.ok(snapshot.tree.includes(row['Use case']));
  });

  await t.test('keeps manual edits during typing and reads back late changes before export', async () => {
    const rows = [];
    let typed = 0;
    let edited = false;
    let checking = false;
    await runDemo({
      observe,
      act: async action => {
        if (action.type === 'type') typed++;
        return act(action);
      },
      progress: label => { checking = label.startsWith('Checking'); },
      wait: async () => {
        if (!edited && typed >= 3) {
          edited = true;
          await browser.input({ type: 'press', key: 'ControlOrMeta+A' });
          await browser.input({ type: 'type', text: 'Review icons' });
          await click('Code');
        }
        if (checking) {
          await act({ type: 'fill', ref: await ref('Use case for Swatch'), text: '配色, "品牌"' });
        }
      },
      record: row => rows.push(row),
    });
    assert.equal(edited, true);
    assert.deepEqual(rows, [
      { ...expected[0], 'Use case': 'Review icons' },
      { ...expected[1], 'Use case': '配色, "品牌"' },
      expected[2],
    ]);
  });

  await t.test('a missing result prevents partial or fabricated exports', async () => {
    const rows = [];
    let checking = false;
    await assert.rejects(runDemo({
      act, observe,
      progress: label => { checking = label.startsWith('Checking'); },
      wait: async () => { if (checking) await click('Remove Stacklet'); },
      record: row => rows.push(row),
    }), /Could not verify the Stacklet row/);
    assert.deepEqual(rows, []);
  });

  await t.test('detects a dropped keystroke instead of exporting a partial word', async () => {
    let typed = 0;
    const rows = [];
    await assert.rejects(runDemo({
      observe, progress() {}, wait: async () => {},
      act: async action => {
        if (action.type === 'type' && ++typed === 3) return;
        await act(action);
      },
      record: row => rows.push(row),
    }), /did not accept input for Glyph/);
    assert.deepEqual(rows, []);
  });
});
