import { readFile } from 'node:fs/promises';
import manifest from './package.json' with { type: 'json' };

// Do not accidentally load a different driver from an ancestor node_modules.
// Validate both JS bindings and platform binaries before initializing either.
export async function verifyPackages(arch, read = readFile) {
  const versions = {
    ...manifest.dependencies,
    ['@trycua/cua-driver-win32-' + arch + '-msvc']: manifest.dependencies['@trycua/cua-driver'],
    ['@koromix/koffi-win32-' + arch]: manifest.dependencies.koffi,
  };
  for (const [name, version] of Object.entries(versions)) {
    const file = new URL('./node_modules/' + name + '/package.json', import.meta.url);
    const installed = JSON.parse(await read(file, 'utf8'));
    if (installed.name !== name || installed.version !== version) throw new Error('Unexpected native package version.');
  }
}
