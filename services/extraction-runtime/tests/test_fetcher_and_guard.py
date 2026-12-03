"""InstrumentedFetcher (cache seeding, overrides, refresh, telemetry) and EgressGuard (SSRF)."""
from __future__ import annotations

import hashlib
import time
import zipfile

import httpx
import pytest

from prism_extractor.egress_guard import EgressBlocked, EgressGuard, is_forbidden
from prism_extractor.engine_bootstrap import make_settings
from prism_extractor.instrumented_fetcher import InstrumentedFetcher

URL = "https://portal.example.org/files/viewNitPdf_123.pdf"
PUBLIC = EgressGuard(resolver=lambda host: ["93.184.216.34"])


def cache_name(url: str, suffix: str = ".pdf") -> str:
    return hashlib.sha1(url.encode("utf-8")).hexdigest() + suffix


def make_fetcher(tmp_path, handler=None, guard=PUBLIC, **kwargs) -> InstrumentedFetcher:
    settings = make_settings(offline=kwargs.pop("offline", False))
    settings.request_pause = 0.0
    transport = httpx.MockTransport(handler or (lambda request: httpx.Response(200, content=b"%PDF-1.7 new")))
    return InstrumentedFetcher(settings, tmp_path / "cache", guard=guard, transport=transport, **kwargs)


def test_engine_cache_is_copied_never_modified(tmp_path):
    engine_cache = tmp_path / "engine-downloads"
    engine_cache.mkdir()
    seed = engine_cache / cache_name(URL)
    seed.write_bytes(b"%PDF-1.4 engine copy")
    before = seed.stat().st_mtime_ns
    fetcher = make_fetcher(tmp_path, engine_cache_dir=engine_cache, offline=True)
    fetcher.begin_record()
    result = fetcher.fetch(URL)
    [info] = fetcher.end_record()
    assert result.ok and result.path.parent == tmp_path / "cache"
    assert result.path.read_bytes() == b"%PDF-1.4 engine copy"
    assert info["source"] == "engine-cache" and info["sha256"] == hashlib.sha256(b"%PDF-1.4 engine copy").hexdigest()
    assert seed.stat().st_mtime_ns == before


def test_network_download_is_recorded_per_record(tmp_path):
    fetcher = make_fetcher(tmp_path)
    fetcher.begin_record()
    assert fetcher.fetch(URL).ok
    [info] = fetcher.end_record()
    assert info["source"] == "network" and info["status"] == "ok" and info["size"] == len(b"%PDF-1.7 new")
    assert fetcher.end_record() == []          # telemetry is reset per record


def test_manual_override_replaces_the_url(tmp_path):
    manual = tmp_path / "uploaded.pdf"
    manual.write_bytes(b"%PDF-1.4 uploaded by reviewer")
    fetcher = make_fetcher(tmp_path, handler=lambda r: httpx.Response(403), overrides={URL: str(manual)})
    result = fetcher.fetch(URL)
    assert result.ok and result.path == manual and "manual upload" in result.detail


def test_manual_workbook_is_wrapped_as_boq_archive(tmp_path):
    workbook = tmp_path / "Schedule B.xlsx"
    workbook.write_bytes(b"PK fake workbook bytes")
    zip_url = "https://mirror.example.org/tender/123.zip"
    fetcher = make_fetcher(tmp_path, overrides={zip_url: str(workbook)})
    result = fetcher.fetch(zip_url)
    assert result.ok and result.path.suffix == ".zip"
    with zipfile.ZipFile(result.path) as archive:
        assert archive.namelist() == ["boq.xlsx"]


def test_refresh_downloads_again_and_keeps_old_copy_on_failure(tmp_path):
    cache = tmp_path / "cache"
    cache.mkdir()
    (cache / cache_name(URL)).write_bytes(b"%PDF old")
    ok = make_fetcher(tmp_path, refresh={URL})
    assert ok.fetch(URL).path.read_bytes() == b"%PDF-1.7 new"

    (cache / cache_name(URL)).write_bytes(b"%PDF old")
    failing = make_fetcher(tmp_path, handler=lambda r: httpx.Response(403), refresh={URL})
    failing.begin_record()
    result = failing.fetch(URL)
    [info] = failing.end_record()
    assert result.ok and result.path.read_bytes() == b"%PDF old"
    assert "refresh failed (HTTP 403)" in result.detail and info["refresh_failed"] == "HTTP 403"


def test_a_new_fetcher_retries_urls_that_failed_before(tmp_path):
    calls = []

    def handler(request):
        calls.append(request.url)
        return httpx.Response(404)

    first = make_fetcher(tmp_path, handler=handler)
    first.fetch(URL)
    first.fetch(URL)                     # engine remembers the failure inside one instance
    make_fetcher(tmp_path, handler=handler).fetch(URL)
    assert len(calls) == 2


@pytest.mark.parametrize("address", ["127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.5.4", "169.254.169.254",
                                     "100.64.0.1", "::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"])
def test_non_public_addresses_are_forbidden(address):
    assert is_forbidden(address)


@pytest.mark.parametrize("address", ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])
def test_public_addresses_are_allowed(address):
    assert not is_forbidden(address)


def test_guard_blocks_names_resolving_inside_and_bad_schemes():
    guard = EgressGuard(resolver=lambda host: ["10.0.0.5"])
    with pytest.raises(EgressBlocked):
        guard.check("https://intranet.example.org/a.pdf")
    with pytest.raises(EgressBlocked):
        EgressGuard().check("http://localhost:8080/x")
    with pytest.raises(EgressBlocked):
        EgressGuard().check("file:///etc/passwd")
    PUBLIC.check("https://ted.europa.eu/x")          # does not raise


def test_blocked_download_fails_fast_without_retries(tmp_path):
    guard = EgressGuard(resolver=lambda host: ["169.254.169.254"])
    fetcher = make_fetcher(tmp_path, guard=guard)
    started = time.perf_counter()
    result = fetcher.fetch("http://metadata.example.org/latest/meta-data")
    assert result.status == "failed" and "egress blocked" in result.detail
    assert time.perf_counter() - started < 1.5          # ValueError path: no back-off sleeps
