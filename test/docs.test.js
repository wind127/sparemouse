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

const homepages = ['README.md', 'README.zh-CN.md'];
// The recordings are hosted on the release that produced them, independently of new builds.
const demoVersion = '0.4.0';
const downloads = 'https://github.com/wind127/sparemouse/releases/download/';
const demoVideos = ['', '-zh-CN', '-team', '-team-zh-CN'].map(suffix =>
  'v' + demoVersion + '/sparemouse-' + demoVersion + suffix + '.mp4');
// The portable ZIP and npm package can ship independently.
const windowsVersion = '0.4.1';
const zip = 'v' + windowsVersion + '/sparemouse-' + windowsVersion + '-windows-x64.zip';
const builds = [zip, 'v' + windowsVersion + '/SHA256SUMS'];
const npmPackage = pkg.name + '@' + pkg.version;

test('the optional Windows runtime ships source and pinned dependencies only', () => {
  for (const file of ['windows/*.js', 'windows/package.json', 'windows/npm-shrinkwrap.json',
    'docs/windows-native.md', 'SECURITY.md']) {
    assert.ok(pkg.files.includes(file), file);
  }
  const lock = JSON.parse(readFileSync('windows/npm-shrinkwrap.json', 'utf8'));
  const native = JSON.parse(readFileSync('windows/package.json', 'utf8'));
  assert.deepEqual(native.dependencies, lock.packages[''].dependencies);
  for (const [name, version] of Object.entries(native.dependencies)) {
    assert.equal(pkg.dependencies[name], undefined);
    assert.equal(lock.packages['node_modules/' + name].version, version);
  }
  for (const [key, record] of Object.entries(lock.packages)) {
    if (!key) continue;
    assert.match(record.resolved, /^https:\/\/registry\.npmjs\.org\//);
    assert.match(record.integrity, /^sha512-/);
  }
});

test('portable guides include their evidence and link back to the matching source release', () => {
  const markdown = [...homepages, 'INSTALL.md', 'WINDOWS.md', ...guides];
  const included = new Set([...markdown, 'LICENSE', ...evidence]
    .map(file => resolve(file)));
  for (const file of evidence) assert.ok(existsSync(file), file);
  for (const file of markdown) {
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
  const guides = [...homepages, 'INSTALL.md', 'SECURITY.md', 'CONTRIBUTING.md',
    ...readdirSync('docs').filter(name => name.endsWith('.md')).map(name => join('docs', name))];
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
      assert.ok(builds.includes(asset) || demoVideos.includes(asset), path + ' mentions ' + asset);
    }
    for (const [spec] of text.matchAll(/\bsparemouse@[\w.-]+/g)) {
      assert.equal(spec, npmPackage, path + ' mentions ' + spec);
    }
    if (path.startsWith('README')) {
      assert.ok(text.includes(downloads + zip));
      assert.ok(text.includes('Start Team.cmd'));
    }
  }
});

test('each setup mode has two short copyable prompts and the homepages use the matching defaults', () => {
  const text = readFileSync('docs/prompts.md', 'utf8');
  const prompts = Object.fromEntries(text.split(/^## /m).slice(1).map(block => [
    block.split('\n')[0].trim(), [...block.matchAll(/```text\r?\n([^\x60]+)\r?\n```/g)].map(match => match[1])
  ]));
  for (const mode of ['Demo', 'Team', 'Board', 'Codex', 'Linux desktop', 'Source']) {
    assert.equal(prompts[mode]?.length, 2, mode);
    for (const prompt of prompts[mode]) {
      assert.doesNotMatch(prompt, /[\r\n]/);
      assert.ok(prompt.length <= 90 &&
        prompt.endsWith('https://github.com/wind127/sparemouse/blob/main/INSTALL.md'), prompt);
    }
    assert.match(prompts[mode][1], /\p{Script=Han}/u);
  }
  assert.ok(pkg.files.includes('INSTALL.md'));
  const demo = readFileSync('web/index.html', 'utf8');
  for (const prompt of prompts.Codex) assert.ok(demo.includes(prompt), prompt);
  for (const file of ['web/app.js', 'web/team.js']) {
    assert.ok(readFileSync(file, 'utf8').includes('npx -y ' + npmPackage), file);
  }
  for (const [i, path] of homepages.entries()) {
    const page = readFileSync(path, 'utf8');
    assert.equal(page.match(/```text\r?\n([^\r\n]+)/)?.[1], prompts.Demo[i]);
    assert.ok(page.includes(prompts.Codex[i]));
    const gif = 'docs/assets/hero' + (i ? '.zh-CN' : '') + '.gif';
    assert.ok(page.split('```')[0].includes(gif + ')](' + downloads + demoVideos[i] + ')'));
    assert.ok(page.includes('](' + downloads + demoVideos[i + 2] + ')'));
    assert.match(readFileSync(gif).subarray(0, 6).toString(), /^GIF8[79]a$/);
    assert.ok(page.includes('npx -y ' + npmPackage + ' --open'));
  }
});
