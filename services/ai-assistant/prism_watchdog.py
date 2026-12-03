"""Exit when the PRISM API process goes away, so the sidecars never outlive it.

The API passes its own pid in ``PRISM_PARENT_PID``. On Windows a daemon thread waits on that
process handle (``WaitForSingleObject`` - no polling); elsewhere it checks every 2 s.

Why not "exit when stdin closes"? On Windows a thread blocked in a synchronous read on a stdin pipe
deadlocks other threads that query the standard handles - for example while a native library such
as numpy (used by OCR) initialises. The API therefore starts the sidecars with stdin closed (NUL).
(The venv's python.exe is a launcher, so ``os.getppid()`` would be the launcher, not the API.)
"""
from __future__ import annotations

import os
import sys
import threading
import time

ERROR_INVALID_PARAMETER = 87          # OpenProcess: no process with this pid (it already exited)


def watch_parent() -> None:
    pid = int(os.environ.get("PRISM_PARENT_PID") or 0)
    if pid <= 0:
        return
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        synchronize, infinite = 0x00100000, 0xFFFFFFFF
        handle = kernel32.OpenProcess(synchronize, False, pid)
        if not handle:
            if ctypes.get_last_error() == ERROR_INVALID_PARAMETER:
                os._exit(0)                  # the API is already gone
            print(f"prism watchdog: cannot watch process {pid}; running unwatched", file=sys.stderr)
            return

        def wait() -> None:
            kernel32.WaitForSingleObject(handle, infinite)   # ctypes releases the GIL while waiting
            os._exit(0)
    else:
        def wait() -> None:
            while True:
                time.sleep(2)
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    os._exit(0)
                except PermissionError:
                    pass

    threading.Thread(target=wait, name="parent-watchdog", daemon=True).start()
