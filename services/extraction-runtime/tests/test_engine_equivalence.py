"""Engine equivalence on the client's 630 sample records (offline, cached attachments only).

PRISM must not change extraction results. This test runs the engine's own path
(``load_path`` -> ``deduplicate`` -> ``run_records``) and PRISM's runtime on the same
nine gold files as ONE run, then requires, for every record:

* the same routing (valid / review),
* the same output record (``notice_text`` re-assembled from the placeholder),
* the same review reasons,

plus the per-``script_name`` valid/review counts documented for the engine.
"""
from __future__ import annotations

import json
from collections import Counter

import pytest
from conftest import GOLD_DIR

from prism_extractor.engine_bootstrap import make_settings
from prism_extractor.record_codec import expected_notice_text, restore_notice_text
from prism_extractor.runtime import ExtractionRuntime, RunFile, RunSpec

pytestmark = pytest.mark.gold

EXPECTED_ROUTING = {
    "gb_findtenserv_ca": (288, 1), "gb_findtenserv_spn": (18, 0),
    "in_mahatenders_ca": (50, 0), "in_mahatenders_spn": (24, 19),
    "in_ireps_spn": (0, 49), "in_ireps_amd": (0, 1),
    "eu_tedeuropa_ca": (2, 20), "eu_tedeuropa_spn": (3, 19), "eu_tedeuropa_amd": (0, 6),
    "fr_marcheson_ca": (0, 21), "fr_marcheson_spn": (0, 46),
}


@pytest.fixture(scope="module")
def engine_results(engine_home):
    from tender_extractor.evaluate.runner import run_records
    from tender_extractor.ingest.dedup import deduplicate
    from tender_extractor.ingest.loader import load_path

    if not GOLD_DIR.is_dir():
        pytest.skip("gold samples not present")
    records, dropped = deduplicate(list(load_path(GOLD_DIR)))
    results = run_records(records, make_settings(offline=True), workers=4)
    return {(r.raw.source_file, r.raw.index): r for r in results}, dropped


@pytest.fixture(scope="module")
def prism_events(engine_home, tmp_path_factory):
    from conftest import MemoryChannel

    files = [RunFile(p, p.name, document_id=i) for i, p in enumerate(sorted(GOLD_DIR.glob("*.json")))
             if p.name != "schema.json"]
    channel = MemoryChannel()
    spec = RunSpec(run_id=1, files=files, storage_dir=tmp_path_factory.mktemp("storage"), offline=True, workers=4)
    ExtractionRuntime(spec, channel).run()
    return channel


def test_ledger_accounts_for_all_630_records(prism_events, engine_results):
    _, dropped = engine_results
    started, finished = prism_events.of("started")[0], prism_events.of("finished")[0]
    assert started["total"] == 630
    assert finished["counts"]["duplicate"] == dropped == 63
    assert finished["counts"]["failed"] == 0 and finished["pending"] == 0
    assert finished["counts"]["valid"] + finished["counts"]["review"] == 567


def test_every_record_matches_the_engine(prism_events, engine_results):
    by_ref, _ = engine_results
    processed = [e for e in prism_events.of("record") if e["outcome"] in ("valid", "review")]
    assert len(processed) == len(by_ref)
    mismatches = []
    for event in processed:
        engine = by_ref[(event["file"], event["index"])]
        record = json.loads(event["record_json"])
        raw_text = engine.raw.notice_text
        record = restore_notice_text(record, expected_notice_text(raw_text, event["attachment_text"]))
        if event["outcome"] != engine.status or record != engine.record \
                or event["review_reasons"] != engine.review_reasons:
            mismatches.append(f"{event['file']}#{event['index']}")
    assert mismatches == []


def test_routing_per_script_name(prism_events):
    tally = Counter((e["script_name"], e["outcome"]) for e in prism_events.of("record"))
    actual = {name: (tally[(name, "valid")], tally[(name, "review")]) for name in EXPECTED_ROUTING}
    assert actual == EXPECTED_ROUTING
