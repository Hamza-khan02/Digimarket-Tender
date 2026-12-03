"""Locating the engine, building its ``Settings`` and fingerprinting its code.

``TX_HOME`` points at the engine root (the folder holding ``config/schema.json``). The
engine's own ``settings._find_root`` reads the same variable, so every engine module
(schema loading, profiles) resolves to the same, unmodified installation.
"""
from __future__ import annotations

import hashlib
import os
from functools import lru_cache
from pathlib import Path

from tender_extractor.settings import Settings


class EngineNotFound(RuntimeError):
    pass


@lru_cache(maxsize=1)
def engine_home() -> Path:
    value = os.environ.get("TX_HOME")
    if not value:
        raise EngineNotFound("TX_HOME is not set (it must point at the DGMarket engine folder)")
    root = Path(value).resolve()
    if not (root / "config" / "schema.json").is_file():
        raise EngineNotFound(f"{root} is not the DGMarket engine (config/schema.json missing)")
    return root


def make_settings(*, use_attachments: bool = True, offline: bool = False) -> Settings:
    """Engine settings for PRISM: AI is always off (``llm='none'``)."""
    return Settings(root=engine_home(), use_attachments=use_attachments, offline=offline, llm="none")


@lru_cache(maxsize=1)
def engine_fingerprint() -> str:
    """SHA-256 over the engine's Python source and configuration.

    Stored with every result: when the engine or a profile changes, previously
    "unchanged" records are processed again instead of being skipped forever.
    """
    root = engine_home()
    digest = hashlib.sha256()
    for base, pattern in ((root / "src" / "tender_extractor", "*.py"), (root / "src" / "tender_extractor", "*.md"),
                          (root / "config", "*")):
        for path in sorted(base.rglob(pattern)):
            if path.is_file() and "__pycache__" not in path.parts:
                digest.update(path.relative_to(root).as_posix().encode())
                digest.update(path.read_bytes())
    return digest.hexdigest()


def engine_version() -> str:
    import tender_extractor

    return getattr(tender_extractor, "__version__", "unknown")
