import { origin as parseOrigin } from './browser-policy.js';
import { validateWindowsMode } from './windows.js';

export function permissions(args) {
  const origins = new Set();
  let name = '';
  let desktop = false;
  let windows = false;
  let windowsMode;
  let worker = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mode') {
      if (windowsMode !== undefined) throw new Error('Use --mode once.');
      windowsMode = args[++i];
      if (!windowsMode || windowsMode.startsWith('--')) throw new Error('Specify direct after --mode or omit that option.');
      continue;
    }
    if (args[i] === '--windows') {
      if (windows) throw new Error('Use --windows once.');
      windows = true;
      continue;
    }
    if (args[i] === '--worker') {
      if (worker) throw new Error('Use --worker once.');
      worker = true;
      continue;
    }
    if (args[i] === '--desktop') {
      if (desktop) throw new Error('Use --desktop once.');
      desktop = true;
      continue;
    }
    if (args[i] === '--name') {
      const value = args[++i]?.trim();
      if (name || !value || value.startsWith('--') || !/^[\p{L}\p{N} _.-]{1,40}$/u.test(value)) {
        throw new Error('Give the workspace one short name using letters, numbers, spaces, _ . or -');
      }
      name = value;
      continue;
    }
    if (args[i] !== '--allow') throw new Error('Unknown MCP option. See sparemouse --help.');
    try {
      origins.add(parseOrigin(args[++i]));
    } catch {
      throw new Error('Use --allow followed by an exact HTTP(S) origin, e.g. --allow https://example.org');
    }
  }
  if (!windows && windowsMode !== undefined) throw new Error('Use --mode only with mcp --windows.');
  if (desktop && origins.size) throw new Error('The Linux desktop is offline. Remove --allow.');
  // Older Direct registrations can keep their explicit flag.
  if (windowsMode !== undefined) validateWindowsMode(windowsMode);
  return { pages: [...origins], name, desktop, worker, windows };
}
