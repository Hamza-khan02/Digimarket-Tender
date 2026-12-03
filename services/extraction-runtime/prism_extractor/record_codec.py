"""Lossless record serialisation between the engine and SQL Server.

* The record JSON is produced **once, by Python**, and stored byte-for-byte by the API.
  Node never re-stringifies it, so ``0.0`` stays ``0.0`` and key order is the engine's.
* ``notice_text`` is the largest field (up to ~1.5 MB on TED). It is already stored
  once in ``ingest.RawRecords``, so result/tender JSON carries a placeholder instead
  and exports splice the exact text back in:
  ``notice_text = raw.notice_text + "\\n" + attachment_text`` (as ``pipeline.py`` does).
* ``canonicalize_numbers`` restores float typing on fields the schema declares as
  ``number`` after a record has been edited in the browser (JS has no int/float split).
"""
from __future__ import annotations

import json
from functools import lru_cache

NOTICE_TEXT_PLACEHOLDER = "@@PRISM:NOTICE_TEXT@@"


def expected_notice_text(raw_notice_text: str, attachment_text: str) -> str:
    return raw_notice_text + ("\n" + attachment_text if attachment_text else "")


def encode_record(record: dict, *, strip_notice_text: bool) -> str:
    if strip_notice_text:
        record = {**record, "notice_text": NOTICE_TEXT_PLACEHOLDER}
    return json.dumps(record, ensure_ascii=False)


def restore_notice_text(record: dict, notice_text: str | None) -> dict:
    if record.get("notice_text") == NOTICE_TEXT_PLACEHOLDER and notice_text is not None:
        return {**record, "notice_text": notice_text}
    return record


@lru_cache(maxsize=1)
def _tender_schema() -> tuple[dict, dict]:
    from tender_extractor.validate.schema_validator import load_schema

    schema = load_schema()
    return schema["$defs"]["tender"], schema["$defs"]


def _resolve(node: dict, defs: dict) -> dict:
    seen = 0
    while isinstance(node, dict) and "$ref" in node and seen < 10:
        name = node["$ref"].rsplit("/", 1)[-1]
        node = defs.get(name, {})
        seen += 1
    return node if isinstance(node, dict) else {}


def _branches(node: dict, defs: dict) -> list[dict]:
    """The node itself plus its (resolved) ``anyOf`` / ``oneOf`` alternatives."""
    node = _resolve(node, defs)
    out = [node]
    for key in ("anyOf", "oneOf"):
        for alternative in node.get(key) or []:
            out.extend(_branches(alternative, defs))
    return out


def _types(branches: list[dict]) -> set[str]:
    kinds: set[str] = set()
    for node in branches:
        kind = node.get("type")
        if isinstance(kind, str):
            kinds.add(kind)
        elif isinstance(kind, list):
            kinds.update(kind)
    return kinds


def _coerce(value, node: dict, defs: dict):
    branches = _branches(node, defs)
    kinds = _types(branches)
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int) and "number" in kinds and "integer" not in kinds:
        return float(value)
    if isinstance(value, dict):
        props = next((b["properties"] for b in branches if isinstance(b.get("properties"), dict)), {})
        return {k: (_coerce(v, props[k], defs) if k in props else v) for k, v in value.items()}
    if isinstance(value, list):
        items = next((b["items"] for b in branches if isinstance(b.get("items"), dict)), None)
        return [_coerce(v, items, defs) for v in value] if items is not None else value
    return value


def canonicalize_numbers(record: dict) -> dict:
    tender, defs = _tender_schema()
    return _coerce(record, tender, defs)
