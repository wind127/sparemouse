"""Exercise the OS-supplied apps on a dedicated GitHub Windows runner only."""
import ctypes as c
import ctypes.wintypes as w
import os
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

if (sys.platform != "win32" or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("SPAREMOUSE_OS_SMOKE") != "1"
        or os.environ.get("SPAREMOUSE_INBOX") not in ("classic", "modern")):
    sys.exit("Requires the isolated Windows CI job. No applications started.")

u = c.WinDLL("user32", use_last_error=True)
system = Path(os.environ["SystemRoot"]) / "System32"
modern = os.environ["SPAREMOUSE_INBOX"] == "modern"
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
enabled = bind("IsWindowEnabled", w.BOOL, w.HWND)
windows = bind("EnumWindows", w.BOOL, enum, w.LPARAM)
children = bind("EnumChildWindows", w.BOOL, w.HWND, enum, w.LPARAM)
title = bind("GetWindowTextW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
classname = bind("GetClassNameW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
read = bind("SendMessageTimeoutW", c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM, w.UINT, w.UINT, c.POINTER(c.c_size_t))
hook = bind("SetWinEventHook", w.HANDLE, w.DWORD, w.DWORD, w.HMODULE, event, w.DWORD, w.DWORD, w.DWORD)
unhook = bind("UnhookWinEvent", w.BOOL, w.HANDLE)


def snapshot():
    info, point = Gui(), w.POINT()
    info.size = c.sizeof(info)
    assert gui(0, c.byref(info)) and u.GetCursorPos(c.byref(point)), "Missing interactive Windows desktop"
    return foreground(), info.focus, (point.x, point.y), u.GetClipboardSequenceNumber()


def name_of(method, hwnd):
    result = c.create_unicode_buffer(512)
    method(hwnd, result, len(result))
    return result.value


def pid_of(hwnd):
    value = w.DWORD()
    owner(hwnd, c.byref(value))
    return value.value


def visible_windows(parent=None):
    found = []

    @enum
    def visit(hwnd, _):
        if visible(hwnd):
            found.append(hwnd)
        return True

    if parent:
        children(parent, visit, 0)
    else:
        windows(visit, 0)
    return found


def launch_path(kind):
    if kind == "notepad":
        return system / "notepad.exe"
    return system / ("calc.exe" if modern else "win32calc.exe")


def run(kind):
    exe = launch_path(kind)
    assert exe.is_file(), "Missing Windows fixture " + exe.name
    args = [str(exe)]
    if modern and kind == "notepad":
        document = Path(os.environ["RUNNER_TEMP"]) / ("SpareMouse-" + uuid4().hex + ".txt")
        document.touch(exist_ok=False)
        args.append(str(document))
    before = set(visible_windows())
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = 4  # SW_SHOWNOACTIVATE
    app = subprocess.Popen(args, startupinfo=info)
    try:
        # Packaged apps can use a launcher or ApplicationFrameHost. Identify
        # the newly created top-level window and use its actual owning PID.
        for _ in range(200):
            new = set(visible_windows()) - before
            if not modern:
                found = [h for h in new if pid_of(h) == app.pid]
            elif kind == "calc":
                found = [h for h in new if name_of(title, h) == "Calculator"]
            else:
                found = [h for h in new if document.stem in name_of(title, h)]
            if len(found) == 1:
                hwnd = found[0]
                time.sleep(1)
                if visible(hwnd):
                    break
            time.sleep(0.1)
        else:
            raise RuntimeError("App did not create a unique test window")
        pid = pid_of(hwnd)
        assert pid, "No window owner"
        print(exe.name, name_of(classname, hwnd), "independent foreground at setup:", bool(foreground() and foreground() != hwnd))
        # A brand-new hosted desktop may start with no foreground window or
        # Calculator as the active app. Give the CI observer its own console.
        # No focus API is used. Only start MCP after a separate window exists.
        monitor = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", __file__, kind, str(pid), str(hwnd)],
            creationflags=subprocess.CREATE_NEW_CONSOLE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, timeout=115)
        print(monitor.stdout.decode("utf-8", "replace"))
        assert monitor.returncode == 0, "Observer rejected the run"
    finally:
        # Never terminate a shared host. The disposable VM owns the packaged apps.
        if not modern:
            if app.poll() is None:
                app.terminate()
            app.wait(timeout=5)


def editor_in(hwnd, pid):
    editors = [h for h in visible_windows(hwnd) if pid_of(h) == pid and
               name_of(classname, h).lower() in ("edit", "richeditd2dpt", "richeditd2d", "richedit20w", "richedit50w")]
    assert len(editors) == 1, "Expected one visible Notepad edit control"
    return editors[0]


def text_of(editor, timeout=1000):
    buf, count = c.create_unicode_buffer(256), c.c_size_t()
    if read(editor, 0x000D, len(buf), c.addressof(buf), 2, timeout, c.byref(count)):  # WM_GETTEXT
        return buf.value


def observe(kind, pid, hwnd):
    exe = launch_path(kind)
    assert visible(hwnd) and pid_of(hwnd) == pid
    time.sleep(1)
    editor = editor_in(hwnd, pid) if kind == "notepad" else None
    if editor:
        assert text_of(editor) == "", "Expected a fresh blank Notepad document"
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
    disabled = 0
    inspected = False
    inserted = False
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
            disabled += int(not enabled(hwnd))
            for i, value in enumerate(snapshot()):
                changes[i] += int(value != initial[i])
            # Simulate one operator review only on this isolated test desktop.
            # An actual focus change, a second event or a Notepad event always fails.
            if not modern and kind == "calc" and len(events) == 1 and not inspected and not any(changes):
                first = events[0]
                if (first["target"] and not first["foreground_changed"] and not first["focus_changed"]
                        and time.time_ns() // 1_000_000 - started - first["ms"] >= 100):
                    job.stdin.write(b"REVIEWED\n")
                    job.stdin.flush()
                    inspected = True
            if editor and not inserted and not events and not any(changes) and samples % 5 == 0:
                if text_of(editor, 20) == "Hello 你好":
                    job.stdin.write(b"TYPED\n")
                    job.stdin.flush()
                    inserted = True
            time.sleep(0.005)
    finally:
        unhook(monitor)
    output = job.stdout.read().decode("utf-8", "replace")
    print(output)
    print(exe.name, "samples", samples, "foreground/focus/cursor/clipboard changes", changes,
          "foreground events", len(events), events[:8], flush=True)
    print("Samples during temporary UIA input shield:", disabled, "still enabled after operation:", bool(enabled(hwnd)))
    assert enabled(hwnd), "Window left disabled after native dispatch"
    assert not job.returncode, "Real MCP check failed"
    assert samples and not any(changes), "Unexpected desktop interference"
    assert len(events) == output.count("Guard paused and test operator handed back") == int(inspected), (
        "Every foreground notification must block the agent until an independent handback")
    if kind == "notepad":
        assert visible(hwnd) and pid_of(hwnd) == pid
        assert inserted and editor_in(hwnd, pid) == editor
        assert text_of(editor) == "SpareMouse 后台输入 17 × 23 = 391", "Unexpected Notepad contents"
        print("Independent WM_GETTEXT matched both Unicode insertion and replacement.")


if __name__ == "__main__":
    assert sys.argv[1] in ("calc", "notepad")
    if len(sys.argv) == 2:
        run(sys.argv[1])
    else:
        observe(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))
