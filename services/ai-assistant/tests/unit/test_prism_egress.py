"""PRISM patch: attachment downloads cannot reach private, loopback or cloud-metadata addresses."""
import pytest

from app.acquisition.fetcher import DGFetcher
from app.engine import make_settings


@pytest.fixture
def guarded(monkeypatch, tmp_path):
    monkeypatch.setenv("DG_EGRESS_ALLOW_PRIVATE", "0")
    settings = make_settings(offline=False, use_attachments=True)
    fetcher = DGFetcher(settings)
    fetcher.folder = tmp_path            # never read from or write to the shared download cache
    return fetcher


@pytest.mark.parametrize("url", [
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:8100/api/health",
    "http://localhost/admin",
    "http://10.0.0.5/internal.pdf",
])
def test_internal_targets_are_refused_without_retries(guarded, url):
    result = guarded.fetch(url)
    assert result.status == "failed"
    assert "egress blocked" in result.detail


def test_guard_is_installed_on_every_client(guarded):
    hooks = guarded.client.event_hooks["request"]
    assert any(getattr(h, "__self__", None) is guarded._egress for h in hooks)
