"""Source catalog (from the engine's YAML profiles) and runtime health report."""
from __future__ import annotations

import platform
import sys

import yaml
from tender_extractor.pipeline import _load_sources
from tender_extractor.sources.base import REGISTRY

from . import WIRE_PROTOCOL_VERSION, __version__
from .document_inspector import ocr_available
from .engine_bootstrap import engine_fingerprint, engine_home, engine_version, make_settings

DISPLAY_NAMES = {
    "gb_findtenserv": ("Find a Tender (UK)", "https://www.find-tender.service.gov.uk"),
    "in_mahatenders": ("Mahatenders (Maharashtra, IN)", "https://mahatenders.gov.in"),
    "in_ireps": ("IREPS - Indian Railways", "https://www.ireps.gov.in"),
    "eu_tedeuropa": ("TED - Tenders Electronic Daily (EU)", "https://ted.europa.eu"),
    "fr_marcheson": ("Marchés Online (FR)", "https://www.marchesonline.com"),
}
ATTACHMENT_FAMILIES = {"in_ireps": "nit_pdf", "in_mahatenders": "tender_zip"}


def profiles() -> dict:
    settings = make_settings(use_attachments=False, offline=True)
    _load_sources()
    out = []
    for path in sorted(settings.profiles_dir.glob("*.yaml")):
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        family = data.get("family", path.stem)
        static = data.get("static") or {}
        name, url = DISPLAY_NAMES.get(family, (family, None))
        out.append({
            "family": family, "display_name": name, "base_url": url,
            "country": static.get("country"), "currency": static.get("currency"),
            "language": static.get("main_language"), "kinds": sorted((data.get("by_kind") or {}).keys()),
            "has_extractor": family in REGISTRY, "attachment_role": ATTACHMENT_FAMILIES.get(family),
        })
    return {"sources": out}


def health() -> dict:
    _load_sources()
    root = engine_home()
    return {
        "runtime_version": __version__, "wire_protocol": WIRE_PROTOCOL_VERSION,
        "python": sys.version.split()[0], "platform": platform.platform(),
        "engine_home": str(root), "engine_version": engine_version(), "engine_fingerprint": engine_fingerprint(),
        "schema_found": (root / "config" / "schema.json").is_file(),
        "extractors": sorted(REGISTRY), "ocr_available": ocr_available(), "ai_provider": "none",
    }
