import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { atRoot, evidence, guides, renderGuide } from '../scripts/portable-docs.js';

function headings(path) {
  const text = readFileSync(path, 'utf8');
  return [...text.matchAll(/^#+ (.*)$/gm)].map(([, title]) =>
    title.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replaceAll(' ', '-'));
}

test('portable guides include their evidence and link back to the matching source release', () => {
  const included = new Set(['README.md', 'README.zh-CN.md', 'WINDOWS.md', 'LICENSE', ...guides, ...evidence]
    .map(file => resolve(file)));
  for (const file of evidence) assert.ok(existsSync(file), file);
  for (const file of [...guides, 'WINDOWS.md']) {
    const source = file === 'WINDOWS.md' ? 'docs/windows.md' : file;
    const rendered = renderGuide(readFileSync(source, 'utf8'), pkg);
    const text = file === 'WINDOWS.md' ? atRoot(rendered) : rendered;
    for (const [, link] of text.matchAll(/(?:\]\(|src=")(?!https?:|#)([^)"\s#]+)/g)) {
      const path = resolve(dirname(file), link);
      assert.ok(included.has(path) || ['bin', 'desktop', 'src', 'demo', 'web'].some(dir =>
        (path === resolve(dir) || path.startsWith(resolve(dir) + sep)) && existsSync(path)),
      file + ' needs ' + link);
    }
  }
  assert.equal(renderGuide('[test](../test/example.js)', pkg),
    '[test](https://github.com/wind127/sparemouse/blob/v' + pkg.version + '/test/example.js)');
});

test('both homepages and local guides link to existing files, sections and versioned builds', () => {
  const guides = ['README.md', 'README.zh-CN.md', 'SECURITY.md', 'CONTRIBUTING.md',
    ...readdirSync('docs').filter(name => name.endsWith('.md')).map(name => join('docs', name))];
  const base = 'https://github.com/wind127/sparemouse/releases/download/';
  for (const path of guides) {
    const text = readFileSync(path, 'utf8');
    for (const [, target] of text.matchAll(/(?:\]\(|<img src=")([^)"\s]+)[)"]/g)) {
      if (/^https?:/.test(target)) continue;
      const [file, section] = target.split('#');
      const to = file ? resolve(dirname(path), file) : path;
      assert.ok(existsSync(to), path + ' links to a missing file ' + target);
      if (section) assert.ok(headings(to).includes(section), path + ' links to a missing section ' + target);
    }
    for (const [, asset] of text.matchAll(/\/sparemouse\/releases\/download\/([^\s`)"]+)/g)) {
      assert.ok(asset.startsWith('v' + pkg.version + '/sparemouse-' + pkg.version), path + ' mentions ' + asset);
    }
    if (path.startsWith('README')) {
      assert.ok(text.includes(base + 'v' + pkg.version + '/sparemouse-' + pkg.version + '-windows-x64.zip'));
      assert.ok(text.includes('Start Team.cmd'));
    }
  }
});
