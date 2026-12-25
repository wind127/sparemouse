"""Exercise the OS-supplied apps on a dedicated GitHub Windows runner only."""
import ctypes as c
import ctypes.wintypes as w
import os
import subprocess
import sys
import time
from pathlib import Path

if (sys.platform != "win32" or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("SPAREMOUSE_OS_SMOKE") != "1"):
    sys.exit("Requires the isolated Windows CI job. No applications started.")

u = c.WinDLL("user32", use_last_error=True)
system = Path(os.environ["SystemRoot"]) / "System32"
enum = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
event = c.WINFUNCTYPE(None, w.HANDLE, w.DWORD, w.HWND, w.LONG, w.LONG, w.DWORD, w.DWORD)


def bind(name, result, *args):
    method = getattr(u, name)
    method.restype, method.argtypes = result, args
    return method


class Gui(c.Structure):
    _fields_ = [("size", w.DWORD), ("flags", w.DWORD), ("active", w.HWND), ("focus", w.HWND),
                ("capture", w.HWND), ("menu", w.HWND), ("move", w.HWND), ("caret", w.HWND), ("rect", w.RECT)]


foreground = bind("GetForegroundWindow", w.HWND)
gui = bind("GetGUIThreadInfo", w.BOOL, w.DWORD, c.POINTER(Gui))
owner = bind("GetWindowThreadProcessId", w.DWORD, w.HWND, c.POINTER(w.DWORD))
visible = bind("IsWindowVisible", w.BOOL, w.HWND)
windows = bind("EnumWindows", w.BOOL, enum, w.LPARAM)
child = bind("FindWindowExW", w.HWND, w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR)
read = bind("SendMessageTimeoutW", c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM, w.UINT, w.UINT, c.POINTER(c.c_size_t))
hook = bind("SetWinEventHook", w.HANDLE, w.DWORD, w.DWORD, w.HMODULE, event, w.DWORD, w.DWORD, w.DWORD)
unhook = bind("UnhookWinEvent", w.BOOL, w.HANDLE)


def snapshot():
    info, point = Gui(), w.POINT()
    info.size = c.sizeof(info)
    assert gui(0, c.byref(info)) and u.GetCursorPos(c.byref(point)), "Missing interactive Windows desktop"
    return foreground(), info.focus, (point.x, point.y), u.GetClipboardSequenceNumber()


def target(pid):
    found = []

    @enum
    def visit(hwnd, _):
        value = w.DWORD()
        owner(hwnd, c.byref(value))
        if value.value == pid and visible(hwnd):
            found.append(hwnd)
        return True

    windows(visit, 0)
    return found[0] if len(found) == 1 else None


def run(kind):
    # Both fixtures are fresh classic inbox apps. Start in the background and
    # never activate, restore, move the pointer or send any global keystrokes.
    exe = system / ("win32calc.exe" if kind == "calc" else "notepad.exe")
    assert exe.is_file(), "Missing Windows fixture " + exe.name
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = 4  # SW_SHOWNOACTIVATE
    app = subprocess.Popen([str(exe)], startupinfo=info)
    try:
        for _ in range(100):
            hwnd = target(app.pid)
            if hwnd:
                break
            time.sleep(0.1)
        assert hwnd and app.poll() is None, "App did not create a unique window"
        time.sleep(0.6)
        print(exe.name, "during setup, OS has independent foreground:", bool(foreground() and foreground() != hwnd))
        # A brand-new hosted desktop may start with no foreground window or
        # Calculator as the active app. Give the CI observer its own console.
        # No focus API is used. Only start MCP after a separate window exists.
        monitor = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", __file__, kind, str(app.pid)],
            creationflags=subprocess.CREATE_NEW_CONSOLE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, timeout=115)
        print(monitor.stdout.decode("utf-8", "replace"))
        assert monitor.returncode == 0, "Observer rejected the run"
    finally:
        # Only the process created for this run. Never find/close by app name.
        if app.poll() is None:
            app.terminate()
        app.wait(timeout=5)


def observe(kind, pid):
    exe = Path("win32calc.exe" if kind == "calc" else "notepad.exe")
    hwnd = target(pid)
    assert hwnd
    time.sleep(1)
    initial = snapshot()
    assert initial[0] and initial[0] != hwnd, "No independent foreground window, refusing input"
    changes = [0, 0, 0, 0]
    events = []
    started = time.time_ns() // 1_000_000

    @event
    def changed(_, code, window, obj, index, thread, tick):
        current = snapshot()
        events.append(dict(ms=time.time_ns() // 1_000_000 - started, target=window == hwnd,
                           foreground_changed=current[0] != initial[0], focus_changed=current[1] != initial[1],
                           current_is_target=current[0] == hwnd, object_id=obj, child=index))

    monitor = hook(3, 3, None, changed, 0, 0, 0)  # EVENT_SYSTEM_FOREGROUND
    assert monitor
    samples = 0
    inspected = False
    message = w.MSG()
    try:
        job = subprocess.Popen(["node", "test/windows-live.js", kind, str(pid), str(started)],
                               creationflags=subprocess.CREATE_NO_WINDOW,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        until = time.monotonic() + 100
        while job.poll() is None:
            if time.monotonic() > until:
                job.kill()
                raise TimeoutError("Native smoke timed out")
            while u.PeekMessageW(c.byref(message), None, 0, 0, 1):
                u.TranslateMessage(c.byref(message))
                u.DispatchMessageW(c.byref(message))
            samples += 1
            for i, value in enumerate(snapshot()):
                changes[i] += int(value != initial[i])
            # Simulate one operator review only on this isolated test desktop.
            # An actual focus change, a second event or a Notepad event always fails.
            if kind == "calc" and len(events) == 1 and not inspected and not any(changes):
                first = events[0]
                if (first["target"] and not first["foreground_changed"] and not first["focus_changed"]
                        and time.time_ns() // 1_000_000 - started - first["ms"] >= 100):
                    job.stdin.write(b"REVIEWED\n")
                    job.stdin.flush()
                    inspected = True
            time.sleep(0.005)
    finally:
        unhook(monitor)
    output = job.stdout.read().decode("utf-8", "replace")
    print(output)
    print(exe.name, "samples", samples, "foreground/focus/cursor/clipboard changes", changes,
          "foreground events", len(events), events[:8], flush=True)
    assert not job.returncode, "Real MCP check failed"
    assert samples and not any(changes), "Unexpected desktop interference"
    assert len(events) == output.count("Guard paused and test operator handed back") == int(inspected), (
        "Every foreground notification must block the agent until an independent handback")
    if kind == "notepad":
        assert target(pid) == hwnd
        editor = child(hwnd, None, "Edit", None)
        assert editor, "Expected the classic Notepad edit control"
        buf, count = c.create_unicode_buffer(256), c.c_size_t()
        assert read(editor, 0x000D, len(buf), c.addressof(buf), 2, 1000, c.byref(count))
        assert buf.value == "SpareMouse 后台输入 17 × 23 = 391", "Unexpected Notepad contents"
        print("Independent WM_GETTEXT matched the exact Unicode text.")


if __name__ == "__main__":
    assert sys.argv[1] in ("calc", "notepad")
    if len(sys.argv) == 2:
        run(sys.argv[1])
    else:
        observe(sys.argv[1], int(sys.argv[2]))
