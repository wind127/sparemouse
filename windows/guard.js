// Cua Driver handles all window reads and input. This bridge only checks
// the lifetime of the approved window and holds its cross-process mutex.
export function windowGuard(api) {
  let lifetime, instances;
  return {
    // Process creation time cannot detect HWND reuse on the same GUI thread.
    // Forget destroyed candidates permanently, including during a handoff.
    track() {
      lifetime?.close();
      // Start before SDK enumeration so even a replacement during that
      // asynchronous call cannot inherit a choice. Retain only candidates.
      let destroyed = new Set();
      lifetime = api.watchDestruction?.(id => {
        if (destroyed) destroyed.add(id);
        else instances?.delete(id);
      });
      return windows => {
        lifetime?.poll();
        instances = new Set(windows.map(w => w.windowId).filter(id => !destroyed.has(id)));
        destroyed = undefined;
      };
    },
    close() {
      lifetime?.close();
      lifetime = instances = undefined;
    },
    identity({ pid, windowId }) {
      lifetime?.poll();
      if (instances && !instances.has(windowId)) return;
      const owner = api.owner(windowId);
      if (!owner.thread || owner.pid !== pid) return;
      const created = api.started(pid);
      if (created) return [pid, created, owner.thread, windowId].join('-');
    },
    lock(target) {
      const unlock = api.acquire('Local\\SpareMouse-' + target.pid + '-' + target.windowId);
      if (!unlock) return null;
      if (instances) for (const id of instances) if (id !== target.windowId) instances.delete(id);
      return unlock;
    }
  };
}

export async function createGuard() {
  const { default: koffi } = await import('koffi');
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const thread = user.func('uint32_t GetWindowThreadProcessId(uintptr_t, uint32_t *)');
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
    owner(id) {
      const pid = new Uint32Array(1);
      return { thread: thread(id, pid), pid: pid[0] };
    },
    started(pid) {
      const handle = open(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, 0, pid);
      if (!handle) return;
      try {
        const stamp = new BigUint64Array(4);
        if (times(handle, stamp, stamp.subarray(1), stamp.subarray(2), stamp.subarray(3))) return stamp[0];
      } finally { close(handle); }
    },
    watchDestruction(onDestroy) {
      const message = Buffer.alloc(64);
      const notify = koffi.register((_, event, hwnd, object, child) => {
        if (hwnd && object === 0 && child === 0) onDestroy(BigInt(hwnd));
      }, koffi.pointer(callback));
      const destroy = 0x8001; // EVENT_OBJECT_DESTROY, out of context
      const handle = hook(destroy, destroy, 0, notify, 0, 0, 0);
      if (!handle) {
        koffi.unregister(notify);
        throw new Error('Window lifetime observer unavailable.');
      }
      return {
        // Drain callbacks only at identity checks, without consuming queued messages.
        poll() { peek(message, 0, 0, 0, 0); },
        close() { if (unhook(handle)) koffi.unregister(notify); },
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
