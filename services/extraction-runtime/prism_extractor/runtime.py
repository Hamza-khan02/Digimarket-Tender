"""``ExtractionRuntime`` - runs the engine over a PRISM pipeline run and streams results.

Guarantees the control plane relies on:

1. **Engine equivalence** - records are loaded with the engine's ``load_file`` (only the
   five input fields reach the extractors), ordered like the engine's ``json_files``,
   de-duplicated with the engine's ``dedup_key`` (first record wins, across all files of
   the run - exactly what ``tx run`` does) and processed by ``pipeline.process_record``
   with ``NullLLM`` (rules-only).
2. **Completeness** - every input record yields exactly one ``record`` event with an
   outcome of ``valid | review | failed | duplicate | unchanged``. Records not started
   because of a cancel are reported in ``finished.pending``; nothing is dropped silently.
3. **Incremental processing** - a record is ``unchanged`` (skipped) only when its key and
   content hash are known, its last attachment status was ``ok``/``not_required`` and the
   engine fingerprint is the same. Transient failures and engine updates are never frozen.
"""
from __future__ import annotations

import json
import logging
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from pathlib import Path

from tender_extractor.ai.llm_client import NullLLM
from tender_extractor.ingest.dedup import content_hash, dedup_key
from tender_extractor.ingest.loader import LoadedRecord, load_file
from tender_extractor.pipeline import _load_sources, process_record
from tender_extractor.sources.base import INFO

from .egress_guard import EgressGuard
from .engine_bootstrap import engine_fingerprint, engine_home, engine_version, make_settings
from .instrumented_fetcher import InstrumentedFetcher
from .record_codec import encode_record, expected_notice_text
from .wire_protocol import Channel

log = logging.getLogger("prism.runtime")
REUSABLE_ATTACHMENT_STATUSES = {"ok", "not_required"}


@dataclass
class RunFile:
    path: Path
    original_name: str
    document_id: int | None = None
    indexes: list[int] | None = None


@dataclass
class RunSpec:
    run_id: int | None
    files: list[RunFile]
    storage_dir: Path
    known_path: Path | None = None
    use_attachments: bool = True
    offline: bool = False
    workers: int = 4
    force: bool = False
    overrides: dict[str, str] = field(default_factory=dict)
    refresh_urls: list[str] = field(default_factory=list)
    allow_private_egress: bool = False
    ocr_enabled: bool = False

    @classmethod
    def load(cls, path: str | Path) -> RunSpec:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        options = data.get("options") or {}
        return cls(
            run_id=data.get("run_id"),
            files=[RunFile(Path(f["path"]), f.get("original_name") or Path(f["path"]).name,
                           f.get("document_id"), f.get("indexes")) for f in data["files"]],
            storage_dir=Path(data["storage_dir"]),
            known_path=Path(data["known"]) if data.get("known") else None,
            use_attachments=bool(options.get("use_attachments", True)),
            offline=bool(options.get("offline", False)),
            workers=max(1, int(options.get("workers", 4))),
            force=bool(options.get("force", False)),
            overrides=dict(data.get("overrides") or {}),
            refresh_urls=list(data.get("refresh_urls") or []),
            allow_private_egress=bool(options.get("allow_private_egress", False)),
            ocr_enabled=bool(options.get("ocr_enabled", False)),
        )


@dataclass
class Item:
    file: RunFile
    loaded: LoadedRecord

    @property
    def ref(self) -> dict:
        return {"file": self.file.original_name, "document_id": self.file.document_id, "index": self.loaded.raw.index}


class ExtractionRuntime:
    def __init__(self, spec: RunSpec, channel: Channel, *, transport=None) -> None:
        self.spec = spec
        self.channel = channel
        self.transport = transport          # injected httpx transport (tests)
        self.counts = {k: 0 for k in ("valid", "review", "failed", "duplicate", "unchanged")}

    # -- loading -----------------------------------------------------------------
    def _load(self) -> list[Item]:
        items: list[Item] = []
        # same order as the engine's json_files(): file name, then position in the array
        for run_file in sorted(self.spec.files, key=lambda f: f.original_name.lower()):
            if not run_file.path.is_file():
                raise FileNotFoundError(f"input file not found: {run_file.path}")
            loaded = load_file(run_file.path)
            wanted = set(run_file.indexes) if run_file.indexes is not None else None
            for record in loaded:
                record.raw.source_file = run_file.original_name
                if wanted is None or record.raw.index in wanted:
                    items.append(Item(run_file, record))
        return items

    def _known(self) -> dict:
        if self.spec.known_path and self.spec.known_path.is_file():
            return json.loads(self.spec.known_path.read_text(encoding="utf-8"))
        return {}

    # -- run ---------------------------------------------------------------------
    def run(self) -> int:
        started = time.perf_counter()
        settings = make_settings(use_attachments=self.spec.use_attachments, offline=self.spec.offline)
        _load_sources()
        fingerprint = engine_fingerprint()
        items = self._load()
        known = self._known()
        self.channel.emit("started", run_id=self.spec.run_id, total=len(items), engine_fingerprint=fingerprint,
                          engine_version=engine_version(), python=sys.version.split()[0],
                          options={"use_attachments": self.spec.use_attachments, "offline": self.spec.offline,
                                   "workers": self.spec.workers, "force": self.spec.force})

        queue: list[tuple[Item, str, str]] = []
        first_seen: dict[str, dict] = {}
        for item in items:
            key = dedup_key(item.loaded)
            digest = content_hash(item.loaded.raw.notice_text)
            if key in first_seen:
                self._emit_skip(item, key, digest, "duplicate", duplicate_of=first_seen[key])
                continue
            first_seen[key] = item.ref
            previous = known.get(key)
            if (not self.spec.force and previous
                    and previous.get("content_hash") == digest
                    and previous.get("attachment_status") in REUSABLE_ATTACHMENT_STATUSES
                    and previous.get("engine_fingerprint") == fingerprint):
                self._emit_skip(item, key, digest, "unchanged", tender_id=previous.get("tender_id"))
                continue
            queue.append((item, key, digest))

        fetcher = InstrumentedFetcher(
            settings, self.spec.storage_dir / "attachment-cache",
            engine_cache_dir=engine_home() / "data" / "downloads",
            overrides=self.spec.overrides, refresh=set(self.spec.refresh_urls),
            temp_dir=self.spec.storage_dir / "runs" / str(self.spec.run_id or "adhoc") / "tmp",
            guard=EgressGuard(allow_private=self.spec.allow_private_egress), transport=self.transport)
        pending = 0
        try:
            if self.spec.workers <= 1 or len(queue) < 2:
                for item, key, digest in queue:
                    event = self._process(item, key, digest, settings, fetcher, fingerprint)
                    pending += self._publish(event)
            else:
                with ThreadPoolExecutor(max_workers=self.spec.workers, thread_name_prefix="extract") as pool:
                    futures = [pool.submit(self._process, item, key, digest, settings, fetcher, fingerprint)
                               for item, key, digest in queue]
                    for future in as_completed(futures):
                        pending += self._publish(future.result())
        finally:
            fetcher.close()

        self.channel.emit("finished", run_id=self.spec.run_id, counts=self.counts, pending=pending,
                          cancelled=self.channel.cancelled.is_set(),
                          elapsed_s=round(time.perf_counter() - started, 2))
        return 0

    def _publish(self, event: dict | None) -> int:
        if event is None:               # not started because the run was cancelled
            return 1
        self.counts[event["outcome"]] += 1
        self.channel.emit("record", **event)
        return 0

    def _emit_skip(self, item: Item, key: str, digest: str, outcome: str, **extra) -> None:
        raw = item.loaded.raw
        self.counts[outcome] += 1
        self.channel.emit("record", **item.ref, script_name=raw.script_name, family=raw.family, kind=raw.kind,
                          dedup_key=key, content_hash=digest, outcome=outcome, **extra)

    def _process(self, item: Item, key: str, digest: str, settings, fetcher: InstrumentedFetcher,
                 fingerprint: str) -> dict | None:
        if self.channel.cancelled.is_set():
            return None
        raw = item.loaded.raw
        base = {**item.ref, "script_name": raw.script_name, "family": raw.family, "kind": raw.kind,
                "dedup_key": key, "content_hash": digest, "engine_fingerprint": fingerprint}
        started = time.perf_counter()
        fetcher.begin_record()
        fetches: list[dict] = []
        try:
            result = process_record(raw, settings, NullLLM(), fetcher)
            fetches = fetcher.end_record()
            attachment_text = result.attachment.text or ""
            reconstructable = result.record.get("notice_text") == expected_notice_text(raw.notice_text,
                                                                                       attachment_text)
            event = {
                **base,
                "outcome": result.status,
                "record_json": encode_record(result.record, strip_notice_text=reconstructable),
                "notice_text_mode": "reconstruct" if reconstructable else "inline",
                "attachment_text": attachment_text,
                "review_reasons": result.review_reasons,
                "notes": [f.as_dict() for f in result.flags if f.severity == INFO],
                "attachment": {"status": result.attachment.status, "detail": result.attachment.detail},
            }
            ocr = self._maybe_ocr(result, fetches)
            if ocr:
                event["ocr_text"] = ocr
        except Exception as exc:        # a broken record must never stop the run
            log.error("record %s#%s failed:\n%s", raw.source_file, raw.index, traceback.format_exc())
            fetches = fetches or fetcher.end_record()
            event = {**base, "outcome": "failed", "error": f"{type(exc).__name__}: {exc}"[:2000]}
        event["fetches"] = [{k: v for k, v in f.items() if k != "path"} for f in fetches]
        event["duration_ms"] = int((time.perf_counter() - started) * 1000)
        return event

    def _maybe_ocr(self, result, fetches: list[dict]) -> str | None:
        """Optional OCR for scanned NIT PDFs: stored as a preview for reviewers, never merged."""
        if not self.spec.ocr_enabled or "no text layer" not in (result.attachment.detail or ""):
            return None
        from .document_inspector import ocr_pdf

        for fetch in fetches:
            path = fetch.get("path")
            if fetch.get("status") == "ok" and path and str(path).lower().endswith(".pdf"):
                try:
                    return ocr_pdf(Path(path))
                except Exception as exc:    # OCR is best effort
                    log.warning("OCR failed for %s: %s", fetch.get("url"), exc)
        return None
