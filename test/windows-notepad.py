"""Exercise Notepad tabs on a fresh hosted Windows 11 runner. See docs/windows-ab.md."""
import ctypes as c
import ctypes.wintypes as w
import json
import os
from pathlib import Path
import queue
import re
import runpy
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

# Run the existing CI gate before touching user32 or creating any fixture.
live = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name("windows-live.py"))))
if not live.modern or not __debug__ or len(sys.argv) not in (1, 4):
    sys.exit("Requires the isolated modern Notepad job.")

iconic = live.bind("IsIconic", w.BOOL, w.HWND)
descendant = live.bind("IsChild", w.BOOL, w.HWND, w.HWND)
draft = "SpareMouse unsaved fixture 17 × 23"
poem = "《等风》\n\n一院蝉声暑未消，\n倚门人倦扇轻摇。\n晚风也是贪玩客，\n躲在邻家弄芭蕉。"


def observe(pid, hwnd, document):
    assert document.parent.parent == Path(os.environ["RUNNER_TEMP"]).resolve()
    assert re.fullmatch(r"[a-f0-9]{32}", document.parent.name)
    assert re.fullmatch(r"SpareMouse-[a-f0-9]{32}\.txt", document.name)
    assert document.stem in live.name_of(live.title, hwnd) and document.stat().st_size == 0
    version = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
         "(Get-AppxPackage -Name Microsoft.WindowsNotepad).Version"],
        creationflags=subprocess.CREATE_NO_WINDOW, stderr=subprocess.DEVNULL, timeout=10).decode().strip()
    assert re.fullmatch(r"\d+(?:\.\d+)+", version)
    stamp = document.stat().st_mtime_ns

    def background():
        front = live.foreground()
        return (live.pid_of(hwnd) == pid and live.visible(hwnd) and live.enabled(hwnd) and not iconic(hwnd)
                and front and live.pid_of(front) not in (0, pid))

    def clean():
        return (set(document.parent.iterdir()) == {document} and document.stat().st_size == 0
                and document.stat().st_mtime_ns == stamp)

    def current_editor():
        if live.pid_of(hwnd) != pid:
            return None
        try:
            return live.editor_in(hwnd, pid)
        except AssertionError:
            return None

    assert background()
    original = live.editor_in(hwnd, pid)
    assert live.text_of(original) == ""
    # Fixture setup only. Insert once into the verified, brand-new editor.
    buf = c.create_unicode_buffer(draft)
    assert live.read(original, 0x00C2, 1, c.addressof(buf), 2, 1000, c.byref(c.c_size_t()))  # EM_REPLACESEL
    time.sleep(0.5)
    assert background() and clean() and live.text_of(original) == draft
    initial = live.snapshot()
    events = {"foregroundEvents": 0, "targetEvents": 0}
    changes = dict(foreground=0, focus=0, cursor=0, clipboard=0)

    @live.event
    def changed(_, code, window, obj, index, thread, tick):
        events["foregroundEvents"] += 1
        events["targetEvents"] += int(window == hwnd)

    monitor = live.hook(3, 3, None, changed, 0, 0, 0)
    assert monitor
    samples, editor, report, job = 0, None, None, None
    message = w.MSG()
    responses = queue.SimpleQueue()

    def collect():
        for line in job.stdout:
            responses.put(line.strip())
        responses.put(None)

    try:
        job = subprocess.Popen(["node", "test/windows-notepad.js", str(pid), document.stem],
                               creationflags=subprocess.CREATE_NO_WINDOW, text=True, encoding="utf-8",
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        threading.Thread(target=collect, daemon=True).start()
        deadline = time.monotonic() + 95
        while time.monotonic() < deadline:
            while live.u.PeekMessageW(c.byref(message), None, 0, 0, 1):
                live.u.TranslateMessage(c.byref(message))
                live.u.DispatchMessageW(c.byref(message))
            samples += 1
            for key, value, previous in zip(changes, live.snapshot(), initial):
                changes[key] += int(value != previous)
            if responses.empty():
                time.sleep(0.005)
                continue
            line = responses.get()
            if line is None:
                break
            if line == "CHECK":
                assert editor is None
                editor = current_editor()
                blank = (editor and background() and clean() and editor != original and live.text_of(editor) == ""
                         and descendant(hwnd, original) and live.text_of(original) == draft)
                job.stdin.write("BLANK\n" if blank else "STOP\n")
                job.stdin.flush()
            else:
                report = json.loads(line)
        assert job.wait(timeout=2) == 0 and report
    finally:
        live.unhook(monitor)
        if job and job.poll() is None:
            job.kill()
            job.wait()

    unchanged = None
    if descendant(hwnd, original) and live.pid_of(original) == pid:
        previous = live.text_of(original)
        if previous is not None:
            unchanged = previous == draft
    exact = None
    if editor and current_editor() == editor:
        actual = live.text_of(editor)
        if actual is not None:
            exact = actual.replace("\r\n", "\n").replace("\r", "\n") == poem
    unsaved = clean()
    if not report["failure"] and not (unchanged and exact and unsaved):
        report["failure"] = "independent-readback"
    if not initial[1]:
        changes["focus"] = None
    if not initial[3]:
        changes["clipboard"] = None
    report.update(osBuild=sys.getwindowsversion().build, notepad=version, samples=samples,
                  changedSamples=changes, **events, originalUnchanged=unchanged, exactPoem=exact,
                  fixtureUnsaved=unsaved, otherFileSaves=None, taskVerified=report["failure"] is None)
    print(json.dumps(report), flush=True)
    return report["taskVerified"]


if __name__ == "__main__":
    if len(sys.argv) == 1:
        live.run("notepad", tabs=True)
    else:
        try:
            success = observe(int(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3]).resolve())
        except Exception:
            # Avoid traceback paths, fixture names and provider output in CI logs.
            sys.exit("Isolated fixture or independent observer unavailable. Trial unverified.")
        sys.exit(0 if success else 1)
