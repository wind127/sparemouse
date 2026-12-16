import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { csv, sources } from '../src/sheet.js';

const cli = fileURLToPath(new URL('../bin/sparemouse.js', import.meta.url));
const header = '\uFEFF"Source","Final URL","Title","Heading","Description","Status"\r\n';

async function collect(...args) {
  try {
    const output = await promisify(execFile)(process.execPath, [cli, 'collect', ...args], {
      windowsHide: true, timeout: 45_000, encoding: 'utf8',
    });
    return { code: 0, ...output };
  } catch (error) {
    if (error.killed || typeof error.code !== 'number') throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

async function site(t) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    switch (pathname) {
      case '/guide':
        return response.end(`<!doctype html><title>Café, &quot;蓝色&quot; &amp; 音乐</title>
          <meta name="description" content="He said &quot;yes&quot;, こんにちは">
          <h1>第一章, <em>"Été"</em><br>下一行</h1><h1>Ignore this heading</h1>`);
      case '/start':
        return response.writeHead(302, { Location: '/formula' }).end();
      case '/formula':
        return response.end(`<!doctype html><title>Loading</title>
          <meta name="description" content="  @notes"><h1>+Tag</h1>
          <script>document.title = '=SUM(2,3)'</script>`);
      case '/missing':
        return response.writeHead(404).end('<title>Missing</title><h1>Not found</h1>');
      case '/unavailable':
        return response.writeHead(503).end();
      case '/plain':
        return response.end('<p>No metadata here.</p>');
      default:
        return response.writeHead(404).end();
    }
  }).listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

test('collect writes only UTF-8 CSV, quoting multilingual values and preserving duplicate URLs', async t => {
  const origin = await site(t);
  const guide = origin + '/guide?q=one,two&lang=fr';
  const result = await collect(guide, origin + '/start', guide);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  const row = `"${guide}","${guide}","Café, ""蓝色"" & 音乐","第一章, ""Été""\n下一行","He said ""yes"", こんにちは","OK"\r\n`;
  const formula = `"${origin}/start","${origin}/formula","'=SUM(2,3)","'+Tag","'  @notes","OK"\r\n`;
  assert.equal(result.stdout, header + row + formula + row);
});

test('collect keeps HTTP errors distinct from successful rows, including fragment-only navigation', async t => {
  const origin = await site(t);
  const missing = origin + '/missing';
  const unavailable = origin + '/unavailable';
  const plain = origin + '/plain';
  const result = await collect(missing, missing + '#details', unavailable, plain, plain + '#details');
  assert.equal(result.code, 2, result.stderr || result.stdout);
  assert.equal(result.stdout, header +
    `"${missing}","","","","","Failed: HTTP 404"\r\n` +
    `"${missing}#details","","","","","Failed: HTTP 404"\r\n` +
    `"${unavailable}","","","","","Failed: HTTP 503"\r\n` +
    `"${plain}","${plain}","","","","OK"\r\n` +
    `"${plain}#details","${plain}#details","","","","OK"\r\n`);
});

test('collect rejects invalid CLI arguments without emitting CSV or echoing credentials', async () => {
  for (const args of [[], ['--allow'], ['file:///demo.txt'], ['http:/127.0.0.1'],
    ['http://127.0.0.1/ok', 'http://reader:dummy-secret@127.0.0.1/'],
    Array(21).fill('http://127.0.0.1/')]) {
    const result = await collect(...args);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /SpareMouse: .+/);
    assert.doesNotMatch(result.stderr, /dummy-secret/);
  }
});

test('sources retains input order but grants only distinct exact origins', () => {
  const a = 'https://example.test/a';
  const b = 'http://example.test:8080/b';
  assert.deepEqual(sources([a, b, a]), {
    urls: [a, b, a], origins: ['https://example.test', 'http://example.test:8080'],
  });
  assert.equal(sources(Array(20).fill(a)).urls.length, 20);
  for (const invalid of [null, [false], ['relative'], ['ftp://example.test/'], ['https:relative'],
    ['http:/localhost'], ['https:////127.0.0.1'], ['https:\\example.test'], ['http://foo\nbar.test'],
    ['https://*.test'], [a, b + 'x'.repeat(8192)]]) {
    assert.throws(() => sources(invalid), Error, JSON.stringify(invalid));
  }
});

test('CSV quotes cells and neutralizes formula prefixes even after stripping NUL characters', () => {
  for (const value of ['=1', '+2', '-3', '@notes', '  =1', '\ttext', '\rtext', '\ntext',
    '＝1', '＋2', '－3', '＠notes']) {
    assert.equal(csv([{ Text: value }]), `\uFEFF"Text"\r\n"'${value}"\r\n`);
  }
  assert.equal(csv([{ Text: '\0=1', Extra: 'x="quoted", ok' }]),
    '\uFEFF"Text","Extra"\r\n"\'=1","x=""quoted"", ok"\r\n');
});
