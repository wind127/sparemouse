// The OS bridge has no input, capture, activation or window-management APIs.
// It only validates identity/visibility/foreground and holds a process-local lease.
export function windowGuard(api) {
  let watch, notified = false;
  return {
    canWrite({ windowId }) {
      // WPF UIA peers may call Focus even on a background Invoke or SetValue.
      // Retain inspection but never dispatch to these or unidentified hosts.
      const name = api.className(windowId);
      return Boolean(name && !name.startsWith('HwndWrapper'));
    },
    identity({ pid, windowId }) {
      const owner = api.owner(windowId);
      if (!owner.thread || owner.pid !== pid) return;
      const created = api.started(pid);
      if (created) return [pid, created, owner.thread, windowId].join('-');
    },
    safe({ pid, windowId }, dispatching = false) {
      if (watch?.poll()) notified = true;
      if (notified) return false;
      const active = api.foreground();
      if (!active || BigInt(active) === windowId || api.owner(windowId).pid !== pid) return false;
      const front = api.owner(active).pid;
      return Boolean(front && front !== pid && api.visible(windowId) && (dispatching || api.enabled(windowId)) &&
        !api.iconic(windowId) && api.cloaked(windowId) === 0);
    },
    rearm() {
      // A user explicitly handed back the window. Drop signals from manual control.
      watch?.poll();
      notified = false;
    },
    lock(target) {
      const unlock = api.acquire('Local\\SpareMouse-' + target.pid + '-' + target.windowId);
      if (!unlock) return null;
      try { watch = api.watch?.(target); }
      catch (error) { unlock(); throw error; }
      return () => { watch?.close(); watch = undefined; unlock(); };
    }
  };
}

export async function createGuard() {
  const { default: koffi } = await import('koffi');
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const dwm = koffi.load('dwmapi.dll');
  const thread = user.func('uint32_t GetWindowThreadProcessId(uintptr_t, uint32_t *)');
  const className = user.func('int GetClassNameW(uintptr_t, void *, int)');
  const attribute = dwm.func('int32_t DwmGetWindowAttribute(uintptr_t, uint32_t, uint32_t *, uint32_t)');
  const open = kernel.func('uintptr_t OpenProcess(uint32_t, int, uint32_t)');
  const times = kernel.func('int GetProcessTimes(uintptr_t, uint64_t *, uint64_t *, uint64_t *, uint64_t *)');
  const close = kernel.func('int CloseHandle(uintptr_t)');
  const mutex = kernel.func('uintptr_t CreateMutexW(void *, int, str16)');
  const wait = kernel.func('uint32_t WaitForSingleObject(uintptr_t, uint32_t)');
  const release = kernel.func('int ReleaseMutex(uintptr_t)');
  const callback = koffi.proto('void WindowEvent(uintptr_t, uint32_t, uintptr_t, int32_t, int32_t, uint32_t, uint32_t)');
  const hook = user.func('uintptr_t SetWinEventHook(uint32_t, uint32_t, uintptr_t, WindowEvent *, uint32_t, uint32_t, uint32_t)');
  const unhook = user.func('int UnhookWinEvent(uintptr_t)');
  const peek = user.func('int PeekMessageW(void *, uintptr_t, uint32_t, uint32_t, uint32_t)');
  return windowGuard({
    foreground: user.func('uintptr_t GetForegroundWindow()'),
    visible: user.func('int IsWindowVisible(uintptr_t)'),
    enabled: user.func('int IsWindowEnabled(uintptr_t)'),
    iconic: user.func('int IsIconic(uintptr_t)'),
    className(id) {
      const text = Buffer.alloc(512);
      const length = className(id, text, 256);
      if (length > 0 && length < 255) return text.toString('utf16le', 0, length * 2);
    },
    owner(id) {
      const pid = new Uint32Array(1);
      return { thread: thread(id, pid), pid: pid[0] };
    },
    cloaked(id) {
      const result = new Uint32Array(1);
      if (attribute(id, 14 /* DWMWA_CLOAKED */, result, 4) === 0) return result[0];
    },
    started(pid) {
      const handle = open(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, 0, pid);
      if (!handle) return;
      try {
        const stamp = new BigUint64Array(4);
        if (times(handle, stamp, stamp.subarray(1), stamp.subarray(2), stamp.subarray(3))) return stamp[0];
      } finally { close(handle); }
    },
    watch({ windowId }) {
      // UIA invocation can raise a notification that is gone before the next
      // foreground sample. Keep one bit, never the identity of other windows.
      let activated = false;
      const message = Buffer.alloc(64);
      const notify = koffi.register((_, event, hwnd) => {
        if (BigInt(hwnd) === windowId) activated = true;
      }, koffi.pointer(callback));
      const handle = hook(3, 3, 0, notify, 0, 0, 0); // EVENT_SYSTEM_FOREGROUND, out of context
      if (!handle) {
        koffi.unregister(notify);
        throw new Error('Foreground observer unavailable.');
      }
      return {
        poll() {
          // Pump only this worker's event callbacks. Leave all queued messages intact.
          peek(message, 0, 0, 0, 0);
          const previous = activated;
          activated = false;
          return previous;
        },
        close() {
          if (unhook(handle)) koffi.unregister(notify);
        }
      };
    },
    acquire(name) {
      // Each MCP workspace owns a separate OS process. A crash abandons its mutex.
      const handle = mutex(null, 0, name);
      if (!handle) return;
      const status = wait(handle, 0);
      if (status === 0 || status === 0x80) return () => { release(handle); close(handle); };
      close(handle);
    }
  });
}
