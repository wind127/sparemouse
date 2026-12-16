// Run with Node.js on Windows x64. All artifacts stay inside .work/portable-*.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// https://nodejs.org/en/blog/release/v24.24.0#shasums
const nodeVersion = '24.24.0';
const zipHash = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc';
const exeHash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const pkg = readJson(join(root, 'package.json'));
const lock = readJson(join(root, 'package-lock.json'));
assert.equal(process.platform + '-' + process.arch, 'win32-x64', 'Build on Windows x64.');
assert.equal(pkg.name, 'sparemouse');
assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
assert.equal(lock.version, pkg.version);
assert.equal(lock.lockfileVersion, 3);
for (const [key, dep] of Object.entries(lock.packages)) {
  if (!key) continue;
  assert.match(key, /^node_modules\/[a-zA-Z0-9@_./-]+$/);
  assert(!key.split('/').includes('..'));
  assert.match(dep.resolved, /^https:\/\/registry\.npmjs\.org\/[\w@./-]+\.tgz$/);
  assert.match(dep.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/);
}

function directory(path) {
  mkdirSync(path, { recursive: true });
  assert(lstatSync(path).isDirectory(), 'Expected a directory, not a junction: ' + path);
  return path;
}

function* files(dir, prefix = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) yield* files(join(dir, entry.name), name + '/');
    else {
      assert(entry.isFile(), 'Refusing a non-file entry: ' + name);
      yield name;
    }
  }
}

function copy(source, destination) {
  directory(dirname(destination));
  copyFileSync(source, destination);
}

const work = directory(join(root, '.work'));
const cache = directory(join(work, 'portable-cache'));
const build = mkdtempSync(join(work, 'portable-' + pkg.version + '-'));
const system = join(process.env.SystemRoot, 'System32');
const tar = join(system, 'tar.exe');
const cmd = join(system, 'cmd.exe');
const archive = 'node-v' + nodeVersion + '-win-x64';
const download = join(cache, archive + '.zip');
const toolchain = join(build, archive);
const node = join(toolchain, 'node.exe');
const npm = join(toolchain, 'node_modules/npm/bin/npm-cli.js');
const cleanEnv = { ...process.env, TEMP: build, TMP: build };
for (const name of Object.keys(cleanEnv)) {
  if (/^(node_|npm_|corepack_|tar_options$|sparemouse_|pwdebug$|path$)/i.test(name)) delete cleanEnv[name];
}
cleanEnv.PATH = system;
const run = (exe, args, cwd = build) => execFileSync(exe, args, {
  cwd, windowsHide: true, encoding: 'utf8', env: cleanEnv,
  windowsVerbatimArguments: exe === cmd,
  stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024,
});

console.log('Checking official Node.js ' + nodeVersion + ' for Windows x64...');
if (!existsSync(download)) {
  const part = join(build, archive + '.part');
  run(join(system, 'curl.exe'), [
    '--disable', '--fail', '--show-error', '--silent', '--proto', '=https',
    '--connect-timeout', '20', '--max-time', '600', '--retry', '2', '--output', part,
    'https://nodejs.org/dist/v' + nodeVersion + '/' + archive + '.zip',
  ]);
  assert.equal(sha256(part), zipHash, 'Node.js ZIP SHA-256 mismatch.');
  renameSync(part, download);
}
assert(lstatSync(download).isFile());
assert.equal(sha256(download), zipHash, 'Node.js ZIP SHA-256 mismatch.');
run(tar, ['-xf', download, archive + '/node.exe', archive + '/LICENSE', archive + '/node_modules/npm']);
assert.equal(sha256(node), exeHash, 'Node.js executable SHA-256 mismatch.');
assert.equal(run(node, ['--version']).trim(), 'v' + nodeVersion);

// Use npm from the verified archive, never a globally installed npm or a working node_modules.
const npmOptions = [
  '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier',
  '--registry=https://registry.npmjs.org/', '--cache=' + join(cache, 'npm'),
  '--userconfig=' + join(build, 'user.npmrc'), '--globalconfig=' + join(build, 'global.npmrc'),
];
console.log('Packing SpareMouse and installing locked production dependencies...');
const [pack] = JSON.parse(run(node, [
  npm, 'pack', '--json', '--pack-destination', build, ...npmOptions,
], root));
assert.equal(pack.filename, pkg.name + '-' + pkg.version + '.tgz');
for (const file of pack.files) {
  assert.match(file.path, /^(?:package\.json|LICENSE|README(?:\.[a-zA-Z-]+)?\.md|SECURITY\.md|bin\/sparemouse\.js|(?:src|demo|web)\/[\w-]+\.(?:js|css|html|svg))$/);
}
run(tar, ['-xf', pack.filename]);
const installed = join(build, 'package');
copy(join(root, 'package-lock.json'), join(installed, 'package-lock.json'));
assert.deepEqual(readJson(join(installed, 'package-lock.json')), lock, 'Lockfile changed during build.');
run(node, [npm, 'ci', '--omit=dev', '--no-bin-links', '--prefer-offline', ...npmOptions], installed);
run(node, [npm, 'ls', '--all', '--omit=dev', '--json', ...npmOptions], installed);

const stage = directory(join(build, 'stage'));
const app = directory(join(stage, 'SpareMouse'));
for (const file of pack.files) copy(join(installed, file.path), join(app, file.path));
copy(node, join(app, 'runtime/node.exe'));
copy(join(toolchain, 'LICENSE'), join(app, 'runtime/LICENSE'));

// The optional desktop build context belongs in the ZIP only. It is never run
// by the launcher or included in the npm package.
const desktopFiles = ['desktop/Dockerfile', 'desktop/worker.py', 'desktop/.dockerignore'];
for (const file of [
  ...desktopFiles, 'CONTRIBUTING.md', 'SECURITY.md', 'docs/design.md',
  'docs/desktop.md', 'docs/assets/desktop.jpg', 'docs/launch.md', 'docs/mcp.md', 'docs/quickstart.zh-CN.md',
  'docs/research.md', 'docs/roadmap.md', 'docs/windows.md', 'docs/assets/board.png',
  'docs/assets/demo.gif', 'docs/assets/demo.zh-CN.gif', 'docs/assets/handoff.png', 'docs/results/full-eval.json',
  'docs/results/browser-0.2.0.json', 'docs/results/windows-active-0.2.0.json',
  'docs/results/windows-active.json', 'docs/results/windows-control.json',
]) {
  assert(lstatSync(join(root, file)).isFile(), 'Expected a regular file: ' + file);
  copy(join(root, file), join(app, file));
}
copy(join(app, 'docs/windows.md'), join(app, 'WINDOWS.md'));
const sourceUrl = 'https://github.com/' + pkg.repository.slice('github:'.length) + '/blob/v' + pkg.version + '/';
const evaluation = readFileSync(join(root, 'docs/evaluation.md'), 'utf8')
  .replace(/\]\(\.\.\/(?=scripts\/|test\/)/g, '](' + sourceUrl);
writeFileSync(join(app, 'docs/evaluation.md'), evaluation);

const legal = /licen[cs]e|notice|copyright|copying|third[-_ ]?party/i;
const development = /(?:^|\/)(?:\.|(?:__tests__|tests?|specs?|fixtures?|examples?|benchmarks?|coverage|__mocks__|__snapshots__)(?:\/|$))|[./](?:tests?|specs?)\./i;
const omitTypesAndTools = /\.(?:map|[cm]?tsx?|sh|ps1|cmd|bat|ya?ml)$|^playwright-core\/lib\/tools\/skills\/|\/docs?\//i;
let notices = 0;
for (const file of files(join(installed, 'node_modules'))) {
  if (legal.test(file.split('/').at(-1))) notices++;
  else if (development.test(file) || omitTypesAndTools.test(file)) continue;
  copy(join(installed, 'node_modules', file), join(app, 'node_modules', file));
}
const launcher = [
  '@echo off', 'setlocal DisableDelayedExpansion', 'set "NODE_PATH="', 'set "NODE_OPTIONS="',
  String.raw`"%~dp0runtime\node.exe" "%~dp0bin\sparemouse.js" %*`,
  'set "RESULT=%ERRORLEVEL%"', 'if "%RESULT%"=="0" exit /b 0',
  'if "%~1"=="" pause', 'exit /b %RESULT%', '',
];
writeFileSync(join(app, 'Start SpareMouse.cmd'), launcher.join('\r\n'), 'ascii');

const hashes = new Map();
const privatePaths = [root, process.env.USERPROFILE].filter(Boolean)
  .flatMap(dir => [dir, dir.replaceAll('\\', '/'), dir.replaceAll('\\', '\\\\')]);
for (const file of files(app)) {
  if (file.startsWith('desktop/')) assert(desktopFiles.includes(file), 'Unexpected desktop file: ' + file);
  else assert.doesNotMatch(file, development);
  assert.doesNotMatch(file, /\.(?:pem|pfx|key|log|tgz|zip|bak)$/i);
  if (/\.(?:exe|cmd|ps1|bat|dll|node)$/i.test(file)) {
    assert(['runtime/node.exe', 'Start SpareMouse.cmd'].includes(file), 'Unexpected binary or script: ' + file);
  }
  const bytes = readFileSync(join(app, file));
  if (!file.startsWith('runtime/')) {
    assert(!privatePaths.some(path => bytes.includes(path)), 'Machine-specific path in ' + file);
  }
  if (!file.startsWith('node_modules/') && file.endsWith('.md')) {
    for (const [, link] of bytes.toString().matchAll(/(?:\]\(|src=")(?!https?:|#)([^)"\s#]+)/g)) {
      const target = resolve(dirname(join(app, file)), link);
      assert(target.startsWith(app + '\\') && existsSync(target), 'Broken link in ' + file + ': ' + link);
    }
  }
  hashes.set(file, createHash('sha256').update(bytes).digest('hex'));
}
for (const [dep, record] of Object.entries(lock.packages)) {
  if (!dep || record.dev || record.optional) continue;
  assert.equal(readJson(join(app, dep, 'package.json')).version, record.version);
  assert(readdirSync(join(app, dep)).some(file => legal.test(file)), 'Missing license for ' + dep);
}
console.log('Verifying ' + hashes.size + ' files including ' + notices + ' dependency license and notice files...');
const name = 'sparemouse-' + pkg.version + '-windows-x64.zip';
const output = join(build, name);
run(tar, ['-acf', output, 'SpareMouse'], stage);
const unpack = directory(join(build, 'verify extracted'));
run(tar, ['-xf', output], unpack);
for (const file of files(unpack)) {
  assert(file.startsWith('SpareMouse/'));
  const relative = file.slice('SpareMouse/'.length);
  assert.equal(sha256(join(unpack, file)), hashes.get(relative), 'Unexpected ZIP contents: ' + file);
  hashes.delete(relative);
}
assert.equal(hashes.size, 0, 'Missing files in the extracted ZIP.');
const extracted = join(unpack, 'SpareMouse');
// Exercise the actual launcher from a path containing spaces, without node or npm on PATH.
assert.equal(run(cmd, ['/d', '/s', '/c', '""Start SpareMouse.cmd" --version"'], extracted).trim(), pkg.version);
run(join(extracted, 'runtime/node.exe'), ['--input-type=module', '--eval', "await import('./src/mcp.js')"], extracted);
const report = run(cmd, ['/d', '/s', '/c', '""Start SpareMouse.cmd" doctor"'], extracted);
assert(report.includes('Ready') && report.includes('Node v' + nodeVersion), report);
console.log(report.trim());
const checksum = sha256(output);
writeFileSync(output + '.sha256', checksum + '  ' + name + '\r\n', 'ascii');
console.log(output + '\nSHA-256 ' + checksum);
