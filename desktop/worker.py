"""One private X11 session per container. The only protocol is NDJSON over pipes."""

import base64
import csv
import io
import json
import os
from pathlib import Path
import select
import stat
import subprocess
import sys
import tempfile
import time

from PIL import Image


SIZE = (960, 640)
MAX_LINE = 256 * 1024
MAX_FILE = 1024 * 1024
NOTES = Path("/tmp/SpareMouse/Notes.txt")
SHEET = NOTES.with_name("Sheet.gnumeric")
TEMPLATE = Path("/opt/sparemouse/templates") / SHEET.name
APPS = {
    "e1": ("/usr/bin/mousepad", "--disable-server", "--encoding=UTF-8", str(NOTES)),
    "e2": ("/usr/bin/gnumeric", "--no-splash", str(SHEET)),
    "e3": ("/usr/bin/galculator",),
}
KEYS = {
    "Enter": "Return", "Tab": "Tab", "Backspace": "BackSpace", "Delete": "Delete",
    "Escape": "Escape", "Space": "space", "Shift+Tab": "shift+Tab",
    "ControlOrMeta+A": "ctrl+a", "ControlOrMeta+S": "ctrl+s", "Alt+Tab": "alt+Tab",
    "ArrowLeft": "Left", "ArrowRight": "Right", "ArrowUp": "Up", "ArrowDown": "Down",
    "Home": "Home", "End": "End", "PageUp": "Page_Up", "PageDown": "Page_Down",
}
TREE = """- button "Notes (Mousepad)" [ref=e1]
- button "Sheet.gnumeric (Gnumeric spreadsheet)" [ref=e2]
- button "Calculator (Galculator)" [ref=e3]
Click a ref to launch or focus an app. Use a picture for coordinates.
Type pastes text. ControlOrMeta+A selects all, ControlOrMeta+S saves, Alt+Tab switches apps."""


class DesktopError(Exception):
    """Only these fixed messages can be sent to clients."""


def wait_for(check, seconds, message):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.04)
    raise DesktopError(message)


def run(*args, data=b""):
    subprocess.run(args, input=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   check=True, timeout=1.5)


def integer(value, low, high):
    return type(value) is int and low <= value <= high


def pointer(action):
    scroll = action["type"] == "scroll"
    x, y = action.get("x", 480 if scroll else None), action.get("y", 320 if scroll else None)
    if not integer(x, 0, SIZE[0] - 1) or not integer(y, 0, SIZE[1] - 1):
        raise DesktopError("Point is outside the desktop.")
    args = ["/usr/bin/xdotool", "mousemove", str(x), str(y)]
    if action["type"] == "point":
        args.extend(["click", "1"])
    if scroll:
        delta = action.get("deltaY")
        if not integer(delta, -4096, 4096):
            raise DesktopError("Invalid scroll amount.")
        if delta:
            steps = min(20, (abs(delta) + 99) // 100)
            args.extend(["click", "--repeat", str(steps), "--delay", "12", "5" if delta > 0 else "4"])
    run(*args)


def saved_file(path, directory=None):
    # Hold the original directory open across saves. GTK may replace the file atomically.
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open(path.name if directory is not None else path, flags, dir_fd=directory)
        with os.fdopen(fd, "rb") as file:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or info.st_uid != os.getuid() or info.st_mode & 0o022):
                raise DesktopError("Expected a private regular file without links.")
            data = file.read(MAX_FILE + 1)
            if len(data) > MAX_FILE:
                raise DesktopError("The saved file exceeds 1 MiB.")
            return data
    except OSError:
        raise DesktopError("Cannot open the saved file.") from None


def read_notes(directory):
    try:
        return saved_file(NOTES, directory).decode("utf-8")
    except UnicodeError:
        raise DesktopError("Cannot read Notes.txt as UTF-8.") from None


def conversion_limits():
    import resource

    # Only the converter gets these process limits. The main worker is single-threaded.
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_FILE + 1,) * 2)
    resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024,) * 2)


def convert(*args, timeout=6, env=None):
    try:
        subprocess.run(("/usr/bin/ssconvert", *args), check=True, timeout=timeout, env=env,
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       preexec_fn=conversion_limits)
    except (OSError, subprocess.SubprocessError):
        raise DesktopError("Could not convert the spreadsheet within the desktop limits.") from None


def build_template():
    # Only the image build imports this fixed empty TSV. No desktop session exists yet.
    os.umask(0o077)
    with tempfile.TemporaryDirectory(dir="/tmp") as temp:
        env = {"HOME": temp, "XDG_RUNTIME_DIR": temp, "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8",
               "GSETTINGS_BACKEND": "memory", "GIO_USE_VFS": "local", "NO_AT_BRIDGE": "1"}
        source = Path(temp) / "Sheet1.tsv"
        source.write_bytes(b"\t\n\t\n")
        output = Path(temp) / SHEET.name
        convert("-I", "Gnumeric_stf:stf_csvtab", source, output, timeout=60, env=env)
        data = saved_file(output)
    if not data:
        raise DesktopError("The workbook template is empty.")
    with TEMPLATE.open("xb") as file:
        file.write(data)
        os.fchmod(file.fileno(), 0o400)
    TEMPLATE.parent.chmod(0o500)


def create_sheet(directory):
    # Each desktop gets its own writable file. Never open the image template in Gnumeric.
    data = saved_file(TEMPLATE)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    fd = os.open(SHEET.name, flags, 0o600, dir_fd=directory)
    with os.fdopen(fd, "wb") as file:
        file.write(data)


def parse_sheet(data):
    rows = []
    count = 0
    csv.field_size_limit(MAX_FILE)
    try:
        reader = csv.reader(io.StringIO(data.decode("utf-8"), newline=""), strict=True)
        for row in reader:
            count += len(row)
            if len(rows) >= 10000 or len(row) > 256 or count > 100000:
                raise DesktopError("Sheet exceeds 10000 rows, 256 columns or 100000 cells.")
            rows.append(row)
    except (UnicodeError, csv.Error):
        raise DesktopError("Invalid spreadsheet export.") from None
    if len(json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > MAX_FILE:
        raise DesktopError("Sheet export exceeds 1 MiB.")
    return rows if any(any(row) for row in rows) else []


def read_sheet(directory):
    data = saved_file(SHEET, directory)
    with tempfile.TemporaryDirectory(dir="/tmp") as temp:
        source = Path(temp) / SHEET.name
        source.write_bytes(data)
        # -S numbers sheets from zero in workbook order. Never use sheet names as paths.
        convert("-I", "Gnumeric_XmlIO:sax", "-S", "-T", "Gnumeric_stf:stf_csv",
                source, Path(temp) / "sheet-%n.csv")
        return parse_sheet(saved_file(Path(temp) / "sheet-0.csv"))


class Desktop:
    def __init__(self):
        self.children = []
        self.apps = {}
        self.directory = None

    def launch(self, *args):
        child = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL)
        self.children = [p for p in self.children if p.poll() is None]
        self.children.append(child)
        return child

    def start(self):
        from Xlib import display, error

        os.umask(0o077)
        Path.home().mkdir()
        Path(os.environ["XDG_RUNTIME_DIR"]).mkdir()
        NOTES.parent.mkdir()
        self.directory = os.open(NOTES.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        NOTES.touch(exist_ok=False)

        self.launch("/usr/bin/dbus-daemon", "--session", "--nofork", "--nopidfile",
                    "--address=" + os.environ["DBUS_SESSION_BUS_ADDRESS"])
        self.launch("/usr/bin/Xvfb", ":99", "-screen", "0", "960x640x24",
                    "-nolisten", "tcp", "-noreset", "-dpi", "96")

        def connect():
            try:
                return display.Display(":99")
            except (error.DisplayConnectionError, OSError):
                return None

        self.display = wait_for(connect, 10, "Could not start the virtual display.")
        self.root = self.display.screen().root
        self.launch("/usr/bin/openbox", "--sm-disable")
        wait_for(lambda: self.window_id(self.root, "_NET_SUPPORTING_WM_CHECK"), 8,
                 "Could not start the window manager.")
        self.activate("e1")
        # The first window may have been mapped before its editor received focus.
        # This is the new, empty document only. Never reposition a user's caret on refocus.
        pointer({"type": "point", "x": 320, "y": 220})

    def close(self):
        for child in reversed(self.children):
            if child.poll() is None:
                child.terminate()
        if self.directory is not None:
            os.close(self.directory)

    def prop(self, window, name):
        from Xlib import X, error

        try:
            prop = window.get_full_property(self.display.intern_atom(name), X.AnyPropertyType)
            return prop.value if prop is not None else ()
        except error.BadWindow:
            return ()  # The window closed between listing and reading it.

    def window_id(self, window, name):
        values = self.prop(window, name)
        return values[0] if values else 0

    def window(self, xid):
        return self.display.create_resource_object("window", xid)

    def title(self, xid=None):
        if xid is None:
            xid = self.window_id(self.root, "_NET_ACTIVE_WINDOW")
        raw = self.prop(self.window(xid), "_NET_WM_NAME") if xid else None
        return " ".join(raw[:1024].decode("utf-8", "replace").split())[:256] if raw else "Desktop"

    def sync_window(self, xid, seconds):
        # An X server round trip alone says nothing about the GTK application's
        # event queue. Wait for a matching EWMH reply from the target window.
        from Xlib import X, protocol

        if not xid:
            return
        window = self.window(xid)
        protocols = self.display.intern_atom("WM_PROTOCOLS")
        ping = self.display.intern_atom("_NET_WM_PING")
        if ping not in self.prop(window, "WM_PROTOCOLS"):
            time.sleep(0.08)
            return  # Some dialogs don't implement this optional protocol.
        stamp = (time.monotonic_ns() // 1_000_000) & 0xffffffff or 1
        self.root.change_attributes(event_mask=X.SubstructureNotifyMask)
        try:
            window.send_event(protocol.event.ClientMessage(
                window=xid, client_type=protocols, data=(32, [ping, stamp, xid, 0, 0])))
            self.display.flush()
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                while self.display.pending_events() and time.monotonic() < deadline:
                    reply = self.display.next_event()
                    if (reply.type == X.ClientMessage and reply.client_type == protocols
                            and reply.data[0] == 32 and list(reply.data[1][:3]) == [ping, stamp, xid]):
                        return
                if self.window_id(self.root, "_NET_ACTIVE_WINDOW") != xid:
                    return  # The key may itself have switched windows.
                select.select([self.display], [], [], min(0.05, max(0, deadline - time.monotonic())))
            raise DesktopError("The application stopped responding. Inspect it before retrying.")
        finally:
            self.root.change_attributes(event_mask=X.NoEventMask)
            self.display.flush()

    def keypress(self, key):
        xid = self.window_id(self.root, "_NET_ACTIVE_WINDOW")
        if key == "ctrl+s":
            self.sync_window(xid, 2)
        run("/usr/bin/xdotool", "key", "--clearmodifiers", key)
        if key == "alt+Tab":
            time.sleep(0.08)
            return
        self.sync_window(xid, 2)
        # Clipboard conversion and disk writes can finish after the key event.
        if key == "ctrl+v":
            time.sleep(0.08)
            self.sync_window(xid, 2)
        elif key == "ctrl+s":
            wait_for(lambda: "*" not in self.title(xid), 3,
                     "Save still pending. Inspect the application before exporting.")

    def activate(self, ref):
        if not isinstance(ref, str) or ref not in APPS:
            raise DesktopError("Unknown application reference.")
        app = self.apps.get(ref)
        if ref == "e2" and app is None:
            create_sheet(self.directory)
        launching = app is None or app.poll() is not None
        if launching:
            app = self.apps[ref] = self.launch(*APPS[ref])

        def find_window():
            if app.poll() is not None:
                raise DesktopError("The application closed before opening a window.")
            for xid in self.prop(self.root, "_NET_CLIENT_LIST_STACKING"):
                window = self.window(xid)
                if self.window_id(window, "_NET_WM_PID") == app.pid:
                    return xid

        xid = wait_for(find_window, 14 if launching else 4, "Could not find the application window.")
        if ref != "e3":
            run("/usr/bin/wmctrl", "-i", "-r", hex(xid), "-b", "add,maximized_vert,maximized_horz")
        run("/usr/bin/wmctrl", "-i", "-a", hex(xid))
        wait_for(lambda: self.window_id(self.root, "_NET_ACTIVE_WINDOW") == xid, 3,
                 "Could not focus the application window.")
        self.sync_window(xid, 3)

    def frame(self):
        from Xlib import X

        pixels = self.root.get_image(0, 0, *SIZE, X.ZPixmap, 0xFFFFFFFF)
        image = Image.frombytes("RGB", SIZE, pixels.data, "raw", "BGRX")
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=85)
        return base64.b64encode(buffer.getvalue()).decode("ascii")

    def act(self, action):
        kind = action.get("type")
        if kind == "observe":
            return {"title": self.title(), "tree": TREE}
        if kind == "frame":
            return self.frame()
        if kind == "notes":
            return read_notes(self.directory)
        if kind == "sheet":
            return read_sheet(self.directory)
        if kind == "click":
            self.activate(action.get("ref"))
        elif kind in ("move", "point", "scroll"):
            pointer(action)
        elif kind == "type":
            text = action.get("text")
            if not isinstance(text, str) or len(text) > 16384 or "\0" in text:
                raise DesktopError("Invalid text. Use up to 16384 characters.")
            if text:
                # xclip owns only this container's X11 clipboard. Text never enters argv.
                run("/usr/bin/xclip", "-in", "-selection", "clipboard", data=text.encode("utf-8"))
                self.keypress("ctrl+v")
        elif kind == "press":
            key = action.get("key")
            if not isinstance(key, str) or key not in KEYS:
                raise DesktopError("Unsupported desktop key.")
            self.keypress(KEYS[key])
        else:
            raise DesktopError("Unsupported desktop action.")


def serve(reader, writer, desktop, startup_error=None):
    while line := reader.readline(MAX_LINE + 1):
        request_id = 0
        try:
            if len(line) > MAX_LINE:
                while line and not line.endswith(b"\n"):
                    line = reader.readline(MAX_LINE + 1)
                raise DesktopError("Desktop request too large.")
            request = json.loads(line.decode("utf-8"))
            if not isinstance(request, dict) or not integer(request.get("id"), 0, 2**53 - 1):
                raise DesktopError("Invalid desktop request ID.")
            request_id = request["id"]
            if not isinstance(request.get("action"), dict):
                raise DesktopError("Invalid desktop action.")
            if startup_error:
                raise DesktopError(startup_error)
            response = {"id": request_id, "result": desktop.act(request["action"])}
        except DesktopError as exc:
            response = {"id": request_id, "error": str(exc)}
        except Exception:
            response = {"id": request_id, "error": "Desktop request failed."}
        writer.write(json.dumps(response, separators=(",", ":")).encode("ascii") + b"\n")
        writer.flush()


def main():
    # Keep Python libraries' warnings and all child processes off the protocol pipe.
    with os.fdopen(os.dup(1), "wb") as writer, open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        desktop = Desktop()
        startup_error = None
        try:
            desktop.start()
        except DesktopError as exc:
            startup_error = str(exc)
        except Exception:
            startup_error = "Could not initialize the Linux desktop."
        try:
            # Report even startup failures only in response to a request with its ID.
            serve(sys.stdin.buffer, writer, desktop, startup_error)
        finally:
            desktop.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--build-template"]:
        build_template()
    else:
        main()
