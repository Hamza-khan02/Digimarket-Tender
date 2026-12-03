from __future__ import annotations

import io
import json
import os
import sys
import threading
from pathlib import Path

import pytest

sys.dont_write_bytecode = True        # never create __pycache__ inside the engine folder
DEFAULT_ENGINE = Path(r"C:\Users\hamza\OneDrive\Desktop\DG Market Extraction")
os.environ.setdefault("TX_HOME", os.environ.get("ENGINE_HOME", str(DEFAULT_ENGINE)))
ENGINE_HOME = Path(os.environ["TX_HOME"])
GOLD_DIR = ENGINE_HOME / "data" / "gold" / "input_matchbox_ai"
INPUT_FIELDS = ("notice_text", "notice_url", "attachments", "script_name", "crawled_at")


class MemoryChannel:
    """Stands in for the stdout ``Channel``: collects events in memory."""

    def __init__(self) -> None:
        self.events: list[dict] = []
        self.cancelled = threading.Event()
        self._lock = threading.Lock()

    def emit(self, message_type: str, /, **fields) -> None:
        with self._lock:
            self.events.append({"type": message_type, **json.loads(json.dumps(fields, default=str))})

    def of(self, kind: str) -> list[dict]:
        return [e for e in self.events if e["type"] == kind]


@pytest.fixture
def channel() -> MemoryChannel:
    return MemoryChannel()


@pytest.fixture(scope="session")
def engine_home() -> Path:
    if not (ENGINE_HOME / "config" / "schema.json").is_file():
        pytest.skip("DGMarket engine not found (set ENGINE_HOME)")
    return ENGINE_HOME


def gold_inputs(prefix: str, count: int | None = None) -> list[dict]:
    """Input-only copies (the 5 engine fields) of sample records from one gold file."""
    files = sorted(GOLD_DIR.glob(f"{prefix}*.json"))
    if not files:
        pytest.skip(f"gold sample {prefix} not present")
    data = json.loads(files[0].read_text(encoding="utf-8"))
    return [{k: item.get(k) for k in INPUT_FIELDS} for item in data[:count]]


def write_json(path: Path, records: list[dict]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
    return path


def make_boq_xlsx(items: list[tuple[str, float, str, float]]) -> bytes:
    """A workbook in the NIC BoQ layout (same layout the engine's own tests use)."""
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.title = "BoQ1"
    sheet.append(["Tender Inviting Authority: Executive Engineer, PWD Miraj"])
    sheet.append(["Name of Work: Construction of compound wall"])
    sheet.append(["Contract No: 67"])
    sheet.append([])
    sheet.append(["Sl. No.", "Item Description", "Quantity", "Units", "Estimated Rate",
                  "TOTAL AMOUNT Without Taxes", "TOTAL AMOUNT In Words"])
    sheet.append(list(range(1, 8)))
    for n, (description, quantity, unit, rate) in enumerate(items, start=1):
        sheet.append([n, description, quantity, unit, rate, quantity * rate, "INR only"])
    sheet.append([None, "Total in Figures", None, None, None, sum(q * r for _, q, _, r in items)])
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()
