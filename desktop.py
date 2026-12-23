"""Desktop launcher: runs the local server, opens the app in its own window, and registers global hotkeys.

Hotkeys (Windows): Ctrl+Alt+L start/stop listening, Ctrl+Alt+S suggest a reply, Ctrl+Alt+P floating panel,
Ctrl+Alt+M start/stop meeting-audio capture. Start the app with: python desktop.py
"""

import ctypes
import os
import shutil
import subprocess
import sys
import threading
from ctypes import wintypes
from functools import partial
from http.server import ThreadingHTTPServer

import main

URL = f"http://{main.HOST}:{main.PORT}"
MOD_CONTROL = 0x0002
MOD_ALT = 0x0001
MOD_NOREPEAT = 0x4000
WM_HOTKEY = 0x0312
HOTKEYS = {
    1: (ord("L"), "toggle-live"),
    2: (ord("S"), "suggest-now"),
    3: (ord("P"), "toggle-panel"),
    4: (ord("M"), "toggle-capture"),
}


def find_browser() -> str | None:
    candidates = [
        shutil.which("msedge"),
        shutil.which("chrome"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
    ]
    return next((path for path in candidates if path and os.path.exists(path)), None)


def run_hotkeys() -> None:
    user32 = ctypes.windll.user32
    for hotkey_id, (key, _) in HOTKEYS.items():
        if not user32.RegisterHotKey(None, hotkey_id, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, key):
            print(f"Could not register Ctrl+Alt+{chr(key)} (already used by another app).")
    message = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(message), None, 0, 0) != 0:
        if message.message == WM_HOTKEY and message.wParam in HOTKEYS:
            main.push_command(HOTKEYS[message.wParam][1])


def main_desktop() -> None:
    server = ThreadingHTTPServer((main.HOST, main.PORT), partial(main.PracticeLabHandler, directory=str(main.STATIC_DIR)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if sys.platform == "win32":
        threading.Thread(target=run_hotkeys, daemon=True).start()
    browser = find_browser()
    if browser:
        subprocess.Popen([browser, f"--app={URL}"])
    else:
        import webbrowser
        webbrowser.open(URL)
    print(f"SANJEEVV KRISHNA MEETING LAB is running at {URL}. Press Ctrl+C here to quit.")
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()


if __name__ == "__main__":
    main_desktop()
