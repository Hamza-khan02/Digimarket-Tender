"""``InstrumentedFetcher`` - the engine's ``Fetcher`` with observability and control.

A subclass, so the engine is untouched. On top of the engine's cache, retries and
size cap it adds:

* **per-record fetch telemetry** - every fetch (URL, status, detail, size, SHA-256) is
  attributed to the record being processed on the current thread;
* **PRISM-owned cache** outside the engine folder, seeded from the engine's existing
  ``data/downloads`` cache (copied, never written to);
* **manual overrides** - an operator-uploaded file replaces a URL (blocked portal,
  Glacier-archived ZIP). A bare BOQ workbook is wrapped into a ZIP because the engine's
  ``read_boq_bytes`` expects an archive;
* **forced refresh** - the cached copy is set aside and restored if re-download fails;
* **egress guard** - SSRF protection as an httpx request hook;
* **per-URL locks** - two records sharing an attachment cannot race on the ``.part`` file.

A new instance per run also resets the engine's in-memory ``_failed`` list, so a URL
that failed in an earlier run is attempted again.
"""
from __future__ import annotations

import hashlib
import shutil
import threading
import zipfile
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from tender_extractor.attachments.downloader import USER_AGENT, Fetcher, FetchResult

from .egress_guard import EgressGuard

WORKBOOK_SUFFIXES = {".xls", ".xlsx", ".xlsm"}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class InstrumentedFetcher(Fetcher):
    def __init__(self, settings, cache_dir: Path, *, engine_cache_dir: Path | None = None,
                 overrides: dict[str, str] | None = None, refresh: set[str] | None = None,
                 temp_dir: Path | None = None, guard: EgressGuard | None = None,
                 transport: httpx.BaseTransport | None = None) -> None:
        hooks = {"request": [guard.httpx_hook]} if guard else {}
        client = httpx.Client(follow_redirects=True, timeout=settings.download_timeout,
                              headers={"User-Agent": USER_AGENT}, event_hooks=hooks, transport=transport)
        super().__init__(settings, client)
        self.folder = Path(cache_dir)
        self.engine_cache_dir = Path(engine_cache_dir) if engine_cache_dir else None
        self.overrides = dict(overrides or {})
        self.refresh = set(refresh or ())
        self.temp_dir = Path(temp_dir) if temp_dir else self.folder / "_tmp"
        self._refreshed: set[str] = set()
        self._local = threading.local()
        self._url_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
        self._meta_lock = threading.Lock()

    # -- telemetry ---------------------------------------------------------------
    def begin_record(self) -> None:
        self._local.fetches = []

    def end_record(self) -> list[dict]:
        fetches = getattr(self._local, "fetches", [])
        self._local.fetches = []
        return fetches

    def _remember(self, info: dict) -> None:
        if not hasattr(self._local, "fetches"):
            self._local.fetches = []
        self._local.fetches.append(info)

    def _lock_for(self, url: str) -> threading.Lock:
        with self._meta_lock:
            return self._url_locks[url]

    # -- fetch -------------------------------------------------------------------
    def fetch(self, url: str) -> FetchResult:
        with self._lock_for(url or ""):
            info: dict = {"url": url, "source": "network"}
            if url in self.overrides:
                result = self._override(url, Path(self.overrides[url]))
                info["source"] = "manual"
            else:
                result = self._fetch_cached_or_network(url, info)
            info.update(status=result.status, detail=result.detail, from_cache=result.from_cache)
            if result.ok and result.path is not None:
                info["size"] = result.path.stat().st_size
                info["sha256"] = sha256_file(result.path)
                info["cache_file"] = result.path.name
                info["path"] = str(result.path)      # internal; stripped before it is emitted
            self._remember(info)
            return result

    def _fetch_cached_or_network(self, url: str, info: dict) -> FetchResult:
        valid = bool(url) and urlsplit(url).scheme in ("http", "https")
        if not valid:
            return super().fetch(url)
        target = self.cache_path(url)
        backup: Path | None = None
        if url in self.refresh and url not in self._refreshed:
            self._refreshed.add(url)
            self._failed.pop(url, None)
            if target.is_file():
                backup = target.with_suffix(target.suffix + ".bak")
                target.replace(backup)
            info["refresh"] = True
        elif not target.is_file() and self.engine_cache_dir is not None:
            seed = self.engine_cache_dir / target.name
            if seed.is_file() and seed.stat().st_size > 0:
                self.folder.mkdir(parents=True, exist_ok=True)
                shutil.copy2(seed, target)          # read from the engine cache, write to PRISM's
                info["source"] = "engine-cache"
        if target.is_file() and info["source"] == "network":
            info["source"] = "cache"
        result = super().fetch(url)
        if backup is not None:
            if result.ok:
                backup.unlink(missing_ok=True)
            else:
                backup.replace(target)
                info["refresh_failed"] = result.detail
                result = FetchResult(url, target, "ok", f"refresh failed ({result.detail}); previous copy kept",
                                     from_cache=True)
        return result

    def _override(self, url: str, path: Path) -> FetchResult:
        if not path.is_file():
            return FetchResult(url, status="failed", detail=f"manual upload missing: {path.name}")
        if path.suffix.lower() in WORKBOOK_SUFFIXES:
            self.temp_dir.mkdir(parents=True, exist_ok=True)
            wrapped = self.temp_dir / (hashlib.sha1(url.encode("utf-8"), usedforsecurity=False).hexdigest() + ".zip")
            with zipfile.ZipFile(wrapped, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                archive.write(path, arcname="boq" + path.suffix.lower())
            return FetchResult(url, wrapped, "ok", f"manual upload: {path.name} (wrapped as BOQ archive)",
                               from_cache=True)
        return FetchResult(url, path, "ok", f"manual upload: {path.name}", from_cache=True)
