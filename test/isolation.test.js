import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createBrowser } from '../src/browser.js';

test('two live browsers keep separate cookies, storage, focus and input on the same page', async t => {
  const server = createServer((req, res) => {
    const sent = req.headers.cookie?.match(/(?:^|; )owner=([a-z]+)/)?.[1] ?? '';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><meta name="description" content="${sent}">
      <h1></h1><input aria-label="Draft" autocomplete="off"><button>Save</button>
      <script>
        const field = document.querySelector('input');
        function show() {
          document.querySelector('h1').textContent = JSON.stringify({
            cookie: document.cookie, storage: localStorage.getItem('draft'), value: field.value
          });
        }
        field.oninput = show;
        document.querySelector('button').onclick = () => {
          document.cookie = 'owner=' + field.value + '; Path=/; SameSite=Lax';
          localStorage.setItem('draft', 'stored-' + field.value);
          show();
        };
        show();
      </script>`);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + '/shared';
  async function open() {
    const browser = await createBrowser({ origins: [origin] });
    t.after(() => browser.close());
    return browser;
  }
  async function load(browser) {
    const navigation = await browser.act({ type: 'goto', url });
    assert.equal(navigation.url, url);
    const { tree } = await browser.observe();
    function ref(label) {
      const line = tree.split('\n').find(entry => entry.includes(label));
      const match = line?.match(/\[ref=((?:f\d+)?e\d+)\]/);
      assert.ok(match, 'Expected ' + label + ' in ' + tree);
      return match[1];
    }
    return { field: ref('textbox "Draft"'), save: ref('button "Save"') };
  }
  async function verify(browser, value, saved = '', sent = '') {
    const { heading, description } = await browser.act({ type: 'read' });
    assert.equal(description, sent, 'cookie received by the server on the latest page load');
    assert.deepEqual(JSON.parse(heading), {
      cookie: saved ? 'owner=' + saved : '', storage: saved ? 'stored-' + saved : null, value,
    });
  }

  const [left, right] = await Promise.all([open(), open()]);
  const [a, b] = await Promise.all([load(left), load(right)]);
  await Promise.all([verify(left, ''), verify(right, '')]);
  await Promise.all([
    left.act({ type: 'fill', ref: a.field, text: 'red!' }),
    right.act({ type: 'fill', ref: b.field, text: '!blue' }),
  ]);
  // Both fields retain focus. Different edits must reach only their own field.
  await Promise.all([left.input({ type: 'press', key: 'End' }), right.input({ type: 'press', key: 'Home' })]);
  await Promise.all([left.input({ type: 'press', key: 'Backspace' }), right.input({ type: 'press', key: 'Delete' })]);
  await Promise.all([verify(left, 'red'), verify(right, 'blue')]);
  await left.act({ type: 'click', ref: a.save });
  await Promise.all([verify(left, 'red', 'red'), verify(right, 'blue')]);
  await right.act({ type: 'click', ref: b.save });
  await Promise.all([verify(left, 'red', 'red'), verify(right, 'blue', 'blue')]);

  const [, next] = await Promise.all([load(left), load(right)]);
  await Promise.all([verify(left, '', 'red', 'red'), verify(right, '', 'blue', 'blue')]);
  await left.close();
  await right.act({ type: 'click', ref: next.field });
  await right.input({ type: 'type', text: 'green' });
  await right.act({ type: 'click', ref: next.save });
  await verify(right, 'green', 'green', 'blue');
  await load(right);
  await verify(right, '', 'green', 'green');
});
