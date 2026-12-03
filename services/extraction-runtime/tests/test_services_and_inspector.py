"""validate / compose (review workflow) and DocumentInspector (candidates with evidence)."""
from __future__ import annotations

import json

import pytest
from conftest import ENGINE_HOME, gold_inputs, make_boq_xlsx

from prism_extractor.document_inspector import find_candidates, inspect
from prism_extractor.engine_bootstrap import make_settings
from prism_extractor.record_codec import NOTICE_TEXT_PLACEHOLDER
from prism_extractor.record_services import compose, validate


@pytest.fixture(scope="module")
def engine_record(engine_home):
    from tender_extractor.ingest.loader import RawRecord
    from tender_extractor.pipeline import process_record

    item = gold_inputs("gb_findtenserv_spn", 1)[0]
    raw = RawRecord(**item)
    result = process_record(raw, make_settings(offline=True))
    assert result.status == "valid"
    return result.record


def test_validate_accepts_engine_output_and_restores_float_typing(engine_record):
    edited = json.loads(json.dumps({**engine_record, "notice_text": NOTICE_TEXT_PLACEHOLDER}))
    edited["est_amount"] = 125000                       # what a browser edit sends back
    out = validate({"record": edited, "notice_text": engine_record["notice_text"]})
    assert out["valid"], out["errors"]
    stored = json.loads(out["record_json"])
    assert stored["est_amount"] == 125000.0 and isinstance(stored["est_amount"], float)
    assert stored["notice_text"] == NOTICE_TEXT_PLACEHOLDER


def test_validate_reports_field_path_errors(engine_record):
    broken = {**engine_record, "notice_title": "Refer Tender Document", "currency": "pounds", "cpvs": []}
    out = validate({"record": broken})
    fields = {e["field"] for e in out["errors"]}
    assert {"notice_title", "currency", "cpvs"} <= fields
    assert all(e["reason"] == "schema_violation" for e in out["errors"])


def test_validate_detects_identifier_drift(engine_record):
    out = validate({"record": {**engine_record, "local_title": "A completely different published title"}})
    assert out["identifier_suggestion"] and out["identifier_suggestion"] != engine_record["identifier"]


def test_compose_applies_profile_statics_and_business_rules(engine_home):
    out = compose({"script_name": "in_ireps_spn",
                   "notice_text": "Supply of brake blocks for coaching stock, Northern Railway. " * 3,
                   "fields": {"local_title": "Supply of brake blocks", "notice_no": "04261006",
                              "publish_date": "2026/11/20 10:00:00", "made_up_field": 1}})
    record = json.loads(out["record_json"])
    assert record["currency"] == "INR" and record["main_language"] == "EN"
    assert record["notice_title"] == "Supply Of Brake Blocks"           # finalise(): title case
    assert record["is_deadline_assumed"] is True                         # publish + 15 days rule
    assert record["identifier"].startswith("in_ireps_spn04261006")
    assert out["unknown_fields"] == ["made_up_field"]


def test_candidates_carry_value_page_and_evidence():
    pages = ["NOTICE INVITING TENDER\nEstimated Tender Value: INR 50,00,000\nEMD : Rs. 13,000/-",
             "Bid Submission End Date: 15/03/2026 15:00\nTender No. PWD/MRJ/2026/117"]
    found = {c["field"]: c for c in find_candidates(pages)}
    assert found["est_amount"]["value"] == 5000000.0 and found["est_amount"]["currency"] == "INR"
    assert found["est_amount"]["page"] == 1 and "50,00,000" in found["est_amount"]["evidence"]
    assert found["earnest_money_deposit"]["value"] == "13000.00"
    assert found["notice_deadline"]["value"] == "2026/03/15 15:00:00" and found["notice_deadline"]["page"] == 2
    assert found["notice_no"]["value"] == "PWD/MRJ/2026/117"


def test_inspect_boq_workbook(tmp_path):
    path = tmp_path / "BOQ_2191244.xlsx"
    path.write_bytes(make_boq_xlsx([("Excavation in all kinds of soil", 120.0, "Cum", 250.0),
                                    ("Cement concrete 1:2:4", 40.0, "Cum", 5200.0)]))
    out = inspect(path)
    assert out["kind"] == "xlsx" and out["boq"]["status"] == "ok" and len(out["boq"]["items"]) == 2
    assert out["candidates"][0]["field"] == "est_amount" and out["candidates"][0]["value"] == 238000.0


def test_inspect_real_ireps_nit_pdf():
    pdfs = sorted((ENGINE_HOME / "data" / "downloads").glob("*.pdf"))
    if not pdfs:
        pytest.skip("no cached NIT PDFs")
    out = inspect(pdfs[0])
    assert out["kind"] == "pdf" and out["pages"] >= 1 and out["scanned"] is False
    assert out["text"]


def test_inspect_rejects_unknown_formats(tmp_path):
    bogus = tmp_path / "report.pdf"
    bogus.write_bytes(b"MZ\x90\x00 this is really an executable")
    with pytest.raises(ValueError):
        inspect(bogus)
