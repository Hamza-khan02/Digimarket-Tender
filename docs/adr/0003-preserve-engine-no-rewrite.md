# ADR-0003 · Preserve the engine: never modify it, prove equivalence

**Status:** accepted · **Date:** 2026-11-25

## Decision
- **Read-only import.** The runtime has its own venv. A `.pth` file points at `ENGINE_HOME/src`. `pip install -e` is not used, because it writes `*.egg-info` into the engine. Package versions are copied from the engine's venv with `pip freeze`.
- **No stray writes.** Spawned with `PYTHONDONTWRITEBYTECODE=1`, so no `__pycache__` folders appear inside the engine.
- **Separate cache.** PRISM keeps its own attachment cache under `STORAGE_DIR`. Files from the engine's `data/downloads` are *copied*, never written back.
- **Extension, not modification.** Behaviour is added by subclassing and wrapping:
  - `InstrumentedFetcher(Fetcher)` adds telemetry, manual overrides, refresh and the egress guard.
  - `RecordComposer` calls `empty_record` → `_static_fields` → `finalise`.
- **Integrity check.** `scripts/engine_manifest.py` records SHA-256 hashes of the engine's `src`, `config`, `tests`, `docs`, `pyproject.toml` and `README.md`, and verifies them after any work.
- **Equivalence check.** `tests/test_engine_equivalence.py` runs the engine's own path (`load_path` → `deduplicate` → `run_records`) and PRISM's runtime on the nine gold files as one run. It requires identical routing, output record and review reasons for every record, plus the documented per-`script_name` counts.

## Divergences (documented on purpose)
- **Duplicates across runs.** Within one run the first record wins, exactly as the engine does. Across runs the newest content wins, because a re-crawl is newer data. Human-edited tenders are never overwritten.
- **`unchanged` skip.** Skipping a record requires the same content hash, attachment status `ok` or `not_required`, and the same engine fingerprint. Otherwise the record is reprocessed.
