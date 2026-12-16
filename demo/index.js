import { readFileSync } from 'node:fs';

const home = 'https://demo.test/';

function asset(file, mime) {
  return {
    body: readFileSync(new URL(file, import.meta.url), 'utf8'),
    contentType: mime + '; charset=utf-8',
  };
}

export const fixtures = {
  [home]: asset('index.html', 'text/html'),
  [home + 'style.css']: asset('style.css', 'text/css'),
  [home + 'app.js']: asset('app.js', 'text/javascript'),
};

// The driver uses the same public accessibility snapshot as an external agent.
// Only Kitpick knows the catalog. No prices or tool names are baked into the task.
function control(tree, role, label) {
  const line = tree.split('\n').find(line => line.includes(`- ${role} "${label}"`));
  const ref = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1];
  if (!ref) throw new Error(`Kitpick is missing the ${label} ${role}.`);
  return { ref, pressed: line.includes('[pressed]') };
}

function candidates(tree) {
  const cards = tree.matchAll(/- article "([^"]+), \$(\d+) per month, ([^"]+)"/g);
  return Array.from(cards, ([, name, price, use]) => ({ name, price: Number(price), use }))
    .filter(tool => tool.price < 15)
    .sort((a, b) => a.price - b.price);
}

function note(tree, name) {
  const lines = tree.split('\n');
  const at = lines.findIndex(line => line.includes(`- textbox "Use case for ${name}"`));
  if (at === -1) return null;
  // A textbox with a placeholder has its value in a separate text node.
  const offset = lines[at + 1]?.includes('- /placeholder:') ? 2 : 1;
  let value = lines[at + offset]?.match(/^\s*- text: (.*)$/)?.[1] ?? '';
  if (value.startsWith('"') && value.endsWith('"')) value = JSON.parse(value);
  return { value, active: lines[at].includes('[active]') };
}

export async function runDemo({ act, observe, wait, progress, record }, category = 'Design') {
  const expected = category === 'Code' ? 2 : 3;
  async function read() {
    const { url, tree } = await observe();
    if (url !== home) throw new Error('The demo left Kitpick. Restart to try again.');
    return tree;
  }

  async function select(label) {
    const { ref, pressed } = control(await read(), 'button', label);
    if (!pressed) await act({ type: 'click', ref });
  }

  // A person may have explored another category while the task was paused.
  async function restoreFilters() {
    await select(category);
    await select('Under $15');
  }

  async function writeNote({ name, use }) {
    const label = `Use case for ${name}`;
    const tree = await read();
    if (note(tree, name)?.value) return;
    await act({ type: 'click', ref: control(tree, 'textbox', label).ref });
    await wait(420);
    let written = '';
    for (const char of use) {
      // A person can edit a note or switch fields during any demo wait.
      const current = note(await read(), name);
      if (!current || current.value !== written.trimEnd()) return;
      if (!current.active) {
        const target = control(await read(), 'textbox', label);
        await act({ type: 'click', ref: target.ref });
      }
      await act({ type: 'type', text: char });
      // Fail on an ignored keystroke instead of mistaking a partial word for
      // a human edit. Trailing spaces are trimmed in accessibility snapshots.
      if (char !== ' ' && note(await read(), name)?.value === written.trimEnd()) {
        throw new Error(`Kitpick did not accept input for ${name}.`);
      }
      written += char;
      await wait(char === ' ' ? 125 : 70);
    }
    await wait(360);
    if (note(await read(), name)?.active) await act({ type: 'press', key: 'Enter' });
  }

  progress('Opening Kitpick');
  await act({ type: 'goto', url: home });
  await wait(800);
  progress('Finding ' + category.toLowerCase() + ' tools');
  await select(category);
  await wait(1000);
  progress('Filtering for plans under $15 a month');
  await select('Under $15');
  await wait(900);

  await restoreFilters();
  const tools = candidates(await read());
  if (tools.length !== expected) throw new Error('Unexpected number of matching ' + category.toLowerCase() + ' tools.');
  progress('Comparing monthly prices');
  // Scan the visible cards in the fixed 960 × 640 demo viewport. Only clicks
  // resolved by accessible name and ref change the page.
  for (const x of [150, 450, 760].slice(0, expected)) {
    await act({ type: 'move', x, y: 288 });
    await wait(460);
  }

  for (const [index, tool] of tools.entries()) {
    progress(`Adding ${tool.name} · ${index + 1} of ${tools.length}`);
    await wait(470);
    if (!note(await read(), tool.name)) {
      await restoreFilters();
      await select('Add ' + tool.name);
    }
    await wait(780);
    progress(`Writing a note for ${tool.name} · ${index + 1} of ${tools.length}`);
    await writeNote(tool);
    await wait(640);
  }

  progress('Checking the shortlist');
  await wait(850);
  const tree = await read();
  const rows = tools.map(({ name, price }) => {
    const entry = note(tree, name);
    if (!entry?.value || !tree.includes(`- row "${name}, $${price} per month"`)) {
      throw new Error(`Could not verify the ${name} row in Kitpick.`);
    }
    return { Tool: name, 'Monthly USD': price, 'Use case': entry.value };
  });
  rows.forEach(row => record(row));
  progress('Your shortlist is ready.');
}
