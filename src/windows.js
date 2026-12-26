import { fork } from 'node:child_process';

export const windowsStopped = 'The Windows driver stopped. An action may have completed. Check the application before reconnecting.';
const missing = 'Windows driver unavailable. Run npm ci --prefix windows --ignore-scripts in the SpareMouse directory.';

export const windowsMode = 'direct';
export function validateWindowsMode(mode = windowsMode) {
  if (mode !== windowsMode) {
    throw new Error('Windows supports Direct only. Use mcp --windows without --mode. Direct does not monitor focus.');
  }
  return windowsMode;
}

// Keep the native runtime out of the MCP server. A wedged UIA provider must not
// block the local pause button or leave a second writer after a timeout.
export function connectDriver(child, { onCrash, onSdkCall }, timeout = 15_000) {
  let pending, closed, closing, timer, ready = false;
  const exited = Promise.withResolvers();
  const startup = Promise.withResolvers();

  function stop(error = new Error(windowsStopped)) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    if (!ready) startup.reject(error);
    else if (!closing) onCrash?.(error);
    pending?.reject(error);
    pending = undefined;
  }

  function terminate() {
    stop();
    child.kill();
  }

  function send(message) {
    try { child.send(message, error => { if (error) terminate(); }); }
    catch { terminate(); }
  }

  function request(method, args) {
    if (closed || closing) return Promise.reject(new Error(windowsStopped));
    if (pending) return Promise.reject(new Error('Another window operation is in progress.'));
    const call = pending = Promise.withResolvers();
    timer = setTimeout(terminate, timeout);
    send({ method, args });
    return call.promise;
  }

  async function interruptible(method, args, signal) {
    signal?.throwIfAborted();
    const cancel = () => app.suspend();
    signal?.addEventListener('abort', cancel, { once: true });
    try { return await request(method, args); }
    finally { signal?.removeEventListener('abort', cancel); }
  }

  const app = {
    name: 'Windows · Cua Driver',
    list: () => request('list'),
    attach: options => request('attach', options),
    observe: signal => interruptible('observe', undefined, signal),
    act: (action, signal) => interruptible('act', action, signal),
    suspend() { if (!closed && !closing) send({ method: 'suspend' }); },
    resume: () => request('resume'),
    async close() {
      if (closed) return;
      if (!closing) {
        closing = true;
        clearTimeout(timer);
        timer = setTimeout(terminate, 2500);
        send({ method: 'close' });
      }
      await exited.promise;
    },
  };
  child.once('exit', () => { stop(); exited.resolve(); });
  child.on('error', () => { stop(); exited.resolve(); });
  child.on('message', message => {
    if (closed || closing) return;
    // Optional private counters for the isolated OS tests. They cannot settle
    // a pending request, extend its deadline or carry SDK arguments.
    if (message.sdkCall && onSdkCall && ['get_window_state', 'click', 'type_text', 'set_value'].includes(message.sdkCall)) {
      return onSdkCall(message.sdkCall);
    }
    clearTimeout(timer);
    if (!ready) {
      if (!message.ready || message.windowsMode !== windowsMode) {
        stop(new Error(message.ready ? 'Windows driver mode mismatch.' : missing));
        child.kill();
        return;
      }
      ready = true;
      return startup.resolve(app);
    }
    const call = pending;
    pending = undefined;
    if (!call) return terminate();
    if (message.error) call.reject(new Error(message.error));
    else call.resolve(message.value);
  });
  timer = setTimeout(terminate, timeout);
  return startup.promise;
}

// The independent native process needs Windows paths, never MCP client
// credentials, runtime overrides or inherited Node preload scripts.
export function driverEnvironment(source) {
  const paths = new Set(['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'PATH', 'APPDATA', 'LOCALAPPDATA',
    'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)']);
  const entries = Object.entries(source).filter(([key]) => paths.has(key.toUpperCase()));
  return { ...Object.fromEntries(entries), DO_NOT_TRACK: '1' };
}

export function createWindows(options = {}) {
  validateWindowsMode(options.windowsMode);
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('Windows native mode requires Windows x64 or ARM64.');
  }
  const args = options.onSdkCall ? ['count'] : [];
  const child = fork(new URL('../windows/worker.js', import.meta.url), args, {
    windowsHide: true, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: driverEnvironment(process.env),
  });
  return connectDriver(child, options);
}
