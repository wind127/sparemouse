// The OS bridge has no input, capture, activation or window-management APIs.
// It only validates identity/visibility/foreground and holds a process-local lease.
export function windowGuard(api) {
  return {
    identity({ pid, windowId }) {
      const owner = api.owner(windowId);
      if (!owner.thread || owner.pid !== pid) return;
      const created = api.started(pid);
      if (created) return [pid, created, owner.thread, windowId].join('-');
    },
    safe({ pid, windowId }) {
      const active = api.foreground();
      if (!active || BigInt(active) === windowId || api.owner(windowId).pid !== pid) return false;
      const front = api.owner(active).pid;
      return Boolean(front && front !== pid && api.visible(windowId) && api.enabled(windowId) &&
        !api.iconic(windowId) && api.cloaked(windowId) === 0);
    },
    lock({ pid, windowId }) {
      return api.acquire('Local\\SpareMouse-' + pid + '-' + windowId);
    }
  };
}

export async function createGuard() {
  const { default: koffi } = await import('koffi');
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const dwm = koffi.load('dwmapi.dll');
  const thread = user.func('uint32_t GetWindowThreadProcessId(uintptr_t, uint32_t *)');
  const attribute = dwm.func('int32_t DwmGetWindowAttribute(uintptr_t, uint32_t, uint32_t *, uint32_t)');
  const open = kernel.func('uintptr_t OpenProcess(uint32_t, int, uint32_t)');
  const times = kernel.func('int GetProcessTimes(uintptr_t, uint64_t *, uint64_t *, uint64_t *, uint64_t *)');
  const close = kernel.func('int CloseHandle(uintptr_t)');
  const mutex = kernel.func('uintptr_t CreateMutexW(void *, int, str16)');
  const wait = kernel.func('uint32_t WaitForSingleObject(uintptr_t, uint32_t)');
  const release = kernel.func('int ReleaseMutex(uintptr_t)');
  return windowGuard({
    foreground: user.func('uintptr_t GetForegroundWindow()'),
    visible: user.func('int IsWindowVisible(uintptr_t)'),
    enabled: user.func('int IsWindowEnabled(uintptr_t)'),
    iconic: user.func('int IsIconic(uintptr_t)'),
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
