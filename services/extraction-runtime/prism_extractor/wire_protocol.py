"""JSON Lines (JSONL) wire protocol between the runtime and the PRISM API.

* Every message is one JSON object on one line, written to the *original* stdout as
  ASCII bytes (``ensure_ascii=True``), so the stream is encoding- and CRLF-proof.
* ``sys.stdout`` is redirected to stderr at start-up: a stray ``print()`` anywhere in
  the engine or a library can never corrupt the protocol stream.
* The control plane cancels a run cooperatively by writing ``cancel`` on stdin.
"""
from __future__ import annotations

import json
import sys
import threading
from typing import Any

from . import WIRE_PROTOCOL_VERSION


class Channel:
    def __init__(self) -> None:
        self._out = sys.stdout.buffer
        sys.stdout = sys.stderr
        self._lock = threading.Lock()
        self.cancelled = threading.Event()

    def emit(self, message_type: str, /, **fields: Any) -> None:
        message = {"type": message_type, "v": WIRE_PROTOCOL_VERSION, **fields}
        line = json.dumps(message, ensure_ascii=True, separators=(",", ":"), default=str) + "\n"
        with self._lock:
            self._out.write(line.encode("ascii"))
            self._out.flush()

    def listen_for_cancel(self) -> None:
        """Watch stdin for a ``cancel`` line (daemon thread; ends with the process)."""

        def reader() -> None:
            try:
                for line in sys.stdin:
                    if line.strip().lower() == "cancel":
                        self.cancelled.set()
                        return
            except (OSError, ValueError):
                return

        threading.Thread(target=reader, name="cancel-listener", daemon=True).start()


def read_stdin_json() -> dict:
    raw = sys.stdin.buffer.read().decode("utf-8")
    return json.loads(raw) if raw.strip() else {}
