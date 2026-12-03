"""Single-record services used by the review workflow.

* ``validate`` - revalidation after a manual edit, with the engine's ``validate_record``
  (one source of validation truth) and identifier-drift detection via ``build_identifier``.
* ``compose`` - builds a manually created tender exactly like the pipeline would:
  ``empty_record()`` -> profile statics (``pipeline._static_fields``) -> user fields ->
  ``finalise()`` -> ``validate_record()``.
"""
from __future__ import annotations

from datetime import UTC, datetime

from tender_extractor.ingest.html_clean import clean_html
from tender_extractor.ingest.loader import RawRecord
from tender_extractor.pipeline import _static_fields
from tender_extractor.postprocess.defaults import RECORD_KEYS, empty_record
from tender_extractor.postprocess.rules import build_identifier, finalise
from tender_extractor.settings import load_profile
from tender_extractor.sources.base import Context
from tender_extractor.validate.schema_validator import validate_record

from .engine_bootstrap import make_settings
from .record_codec import NOTICE_TEXT_PLACEHOLDER, canonicalize_numbers, encode_record, restore_notice_text


def _context(script_name: str, record: dict, settings) -> Context:
    raw = RawRecord(notice_text=record.get("notice_text") or "", notice_url=record.get("notice_url") or "",
                    attachments=list(record.get("attachments") or []), script_name=script_name,
                    crawled_at=record.get("crawled_at") or "")
    return Context(raw=raw, doc=clean_html(raw.notice_text), profile=load_profile(script_name, settings),
                   settings=settings)


def validate(payload: dict) -> dict:
    record = restore_notice_text(dict(payload["record"]), payload.get("notice_text"))
    record = canonicalize_numbers(record)
    errors = [e.as_dict() for e in validate_record(record)]
    script_name = record.get("script_name") or payload.get("script_name") or ""
    suggestion = None
    if script_name:
        ctx = _context(script_name, record, make_settings(use_attachments=False, offline=True))
        rebuilt = build_identifier({**record, "identifier": None}, ctx)
        if rebuilt and rebuilt != record.get("identifier"):
            suggestion = rebuilt
    stripped = record.get("notice_text") == payload.get("notice_text") and payload.get("notice_text") is not None
    return {"errors": errors, "valid": not errors, "identifier_suggestion": suggestion,
            "record_json": encode_record(record, strip_notice_text=stripped)}


def compose(payload: dict) -> dict:
    script_name = payload["script_name"]
    fields = dict(payload.get("fields") or {})
    settings = make_settings(use_attachments=False, offline=True)
    notice_text = payload.get("notice_text") or fields.pop("notice_text", "") or ""
    raw = RawRecord(notice_text=notice_text, notice_url=fields.get("notice_url") or "",
                    attachments=list(fields.get("attachments") or []), script_name=script_name,
                    crawled_at=fields.get("crawled_at") or datetime.now(UTC).isoformat())
    ctx = Context(raw=raw, doc=clean_html(raw.notice_text), profile=load_profile(script_name, settings),
                  settings=settings)
    record = empty_record()
    record.update(_static_fields(ctx))
    unknown = sorted(k for k in fields if k not in RECORD_KEYS)
    record.update({k: v for k, v in fields.items() if k in RECORD_KEYS and k != "notice_text"})
    record = canonicalize_numbers(record)
    finalise(record, ctx)
    errors = [e.as_dict() for e in validate_record(record)]
    return {"errors": errors, "valid": not errors, "unknown_fields": unknown,
            "flags": [f.as_dict() for f in ctx.flags], "family": ctx.profile.get("family"),
            "record_json": encode_record(record, strip_notice_text=True), "notice_text": notice_text,
            "placeholder": NOTICE_TEXT_PLACEHOLDER}
