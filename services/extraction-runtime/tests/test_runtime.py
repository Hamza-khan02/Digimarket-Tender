"""ExtractionRuntime: completeness ledger, duplicates, incremental skip, cancel, failure isolation."""
from __future__ import annotations

import json

import pytest
from conftest import gold_inputs, write_json

from prism_extractor import runtime as runtime_module
from prism_extractor.record_codec import NOTICE_TEXT_PLACEHOLDER
from prism_extractor.runtime import ExtractionRuntime, RunFile, RunSpec


def make_spec(tmp_path, files, **options) -> RunSpec:
    return RunSpec(run_id=1, files=files, storage_dir=tmp_path / "storage",
                   offline=options.pop("offline", True), workers=options.pop("workers", 2), **options)


@pytest.fixture
def fts_file(tmp_path, engine_home):
    records = gold_inputs("gb_findtenserv_spn", 4)
    records.append(dict(records[1]))                      # an exact re-crawl -> duplicate
    return write_json(tmp_path / "in" / "gb_findtenserv_spn_2026-01-27.json", records)


def test_every_input_record_yields_exactly_one_event(tmp_path, channel, fts_file):
    spec = make_spec(tmp_path, [RunFile(fts_file, fts_file.name, document_id=7)])
    assert ExtractionRuntime(spec, channel).run() == 0

    records = channel.of("record")
    assert sorted(e["index"] for e in records) == [0, 1, 2, 3, 4]
    outcomes = {e["index"]: e["outcome"] for e in records}
    assert outcomes[4] == "duplicate"
    assert all(outcomes[i] in ("valid", "review") for i in range(4))
    duplicate = next(e for e in records if e["index"] == 4)
    assert duplicate["duplicate_of"] == {"file": fts_file.name, "document_id": 7, "index": 1}

    started, finished = channel.of("started")[0], channel.of("finished")[0]
    assert started["total"] == 5 and len(started["engine_fingerprint"]) == 64
    counts = finished["counts"]
    assert sum(counts.values()) + finished["pending"] == started["total"]      # completeness invariant


def test_record_json_is_engine_output_with_notice_text_placeholder(tmp_path, channel, fts_file):
    spec = make_spec(tmp_path, [RunFile(fts_file, fts_file.name)])
    ExtractionRuntime(spec, channel).run()
    event = next(e for e in channel.of("record") if e["outcome"] in ("valid", "review"))
    record = json.loads(event["record_json"])
    assert event["notice_text_mode"] == "reconstruct"
    assert record["notice_text"] == NOTICE_TEXT_PLACEHOLDER
    assert record["script_name"] == "gb_findtenserv_spn"
    assert isinstance(record["est_amount"], float)                 # Python serialised it, not Node
    assert event["attachment"]["status"] == "not_required"


def test_unchanged_records_are_skipped_unless_engine_or_attachments_changed(tmp_path, channel, fts_file):
    spec = make_spec(tmp_path, [RunFile(fts_file, fts_file.name)])
    ExtractionRuntime(spec, channel).run()
    first = {e["dedup_key"]: e for e in channel.of("record") if e["outcome"] in ("valid", "review")}
    known = {k: {"content_hash": e["content_hash"], "attachment_status": e["attachment"]["status"],
                 "engine_fingerprint": e["engine_fingerprint"], "tender_id": i}
             for i, (k, e) in enumerate(first.items())}
    known_path = write_json(tmp_path / "known.json", [])
    known_path.write_text(json.dumps(known), encoding="utf-8")

    second = type(channel)()
    ExtractionRuntime(make_spec(tmp_path, [RunFile(fts_file, fts_file.name)], known_path=known_path), second).run()
    outcomes = sorted(e["outcome"] for e in second.of("record"))
    assert outcomes == ["duplicate", "unchanged", "unchanged", "unchanged", "unchanged"]

    stale = {k: {**v, "engine_fingerprint": "older-engine"} for k, v in known.items()}
    known_path.write_text(json.dumps(stale), encoding="utf-8")
    third = type(channel)()
    ExtractionRuntime(make_spec(tmp_path, [RunFile(fts_file, fts_file.name)], known_path=known_path), third).run()
    assert "unchanged" not in {e["outcome"] for e in third.of("record")}

    forced = type(channel)()
    known_path.write_text(json.dumps(known), encoding="utf-8")
    ExtractionRuntime(make_spec(tmp_path, [RunFile(fts_file, fts_file.name)], known_path=known_path, force=True),
                      forced).run()
    assert "unchanged" not in {e["outcome"] for e in forced.of("record")}


def test_cancelled_run_reports_pending_records(tmp_path, channel, fts_file):
    channel.cancelled.set()
    ExtractionRuntime(make_spec(tmp_path, [RunFile(fts_file, fts_file.name)]), channel).run()
    finished = channel.of("finished")[0]
    assert finished["cancelled"] is True
    assert finished["pending"] == 4                 # 4 unique records never started
    assert finished["counts"]["duplicate"] == 1     # duplicates are decided before processing


def test_one_broken_record_does_not_stop_the_run(tmp_path, channel, fts_file, monkeypatch):
    real = runtime_module.process_record

    def flaky(raw, *args, **kwargs):
        if raw.index == 2:
            raise RuntimeError("simulated extractor crash")
        return real(raw, *args, **kwargs)

    monkeypatch.setattr(runtime_module, "process_record", flaky)
    ExtractionRuntime(make_spec(tmp_path, [RunFile(fts_file, fts_file.name)]), channel).run()
    by_index = {e["index"]: e for e in channel.of("record")}
    assert by_index[2]["outcome"] == "failed"
    assert "simulated extractor crash" in by_index[2]["error"]
    assert {by_index[i]["outcome"] for i in (0, 1, 3)} <= {"valid", "review"}


def test_index_subset_processes_only_those_records(tmp_path, channel, fts_file):
    spec = make_spec(tmp_path, [RunFile(fts_file, fts_file.name, indexes=[0, 3])])
    ExtractionRuntime(spec, channel).run()
    assert sorted(e["index"] for e in channel.of("record")) == [0, 3]


def test_missing_input_file_is_a_clear_error(tmp_path, channel, engine_home):
    spec = make_spec(tmp_path, [RunFile(tmp_path / "nope.json", "nope.json")])
    with pytest.raises(FileNotFoundError):
        ExtractionRuntime(spec, channel).run()
