# PRISM runtime wire protocol (v1)

The API spawns `python -B -m prism_extractor <command>` with:

- an argument array and no shell;
- `cwd = services/extraction-runtime`;
- a minimal environment: `TX_HOME`, `PYTHONUTF8=1`, `PYTHONDONTWRITEBYTECODE=1`, `OCR_ENABLED`, and an optional `HTTPS_PROXY`.

**Framing rules**

- Each message is a single JSON object on one line, written as ASCII to the **original** stdout.
- `sys.stdout` is redirected to stderr, so a stray `print()` can never corrupt the stream.
- stderr is the human log. It is streamed to `STORAGE_DIR/logs/run-<id>.log`.
- Every message carries `"v": 1`.

## Commands

| Command | Input | Output |
|---|---|---|
| `extract --spec run.json` | spec file (below) | `started` → one `record` per input record → `finished` |
| `validate` | stdin `{record, notice_text?}` | `result {errors[], valid, identifier_suggestion, record_json}` |
| `compose` | stdin `{script_name, notice_text, fields}` | `result {record_json, errors, flags, unknown_fields}` |
| `inspect --file <path>` | - | `result {kind, pages, scanned, text, boq?, ireps_nit?, candidates[]}` |
| `profiles` | - | `result {sources[]}` |
| `health` | - | `result {python, engine_version, engine_fingerprint, extractors, ocr_available}` |

Any command can emit `{"type":"fatal","error":"..."}`, after which the process exits with a non-zero code.

## Run spec

```json
{
  "run_id": 14,
  "files": [{"path": "C:/PrismData/uploads/21/eu_tedeuropa_2026.json", "original_name": "eu_tedeuropa_2026.json", "document_id": 21, "indexes": null}],
  "storage_dir": "C:/PrismData",
  "known": "C:/PrismData/runs/14/known.json",
  "options": {"use_attachments": true, "offline": false, "workers": 4, "force": false, "allow_private_egress": false, "ocr_enabled": false},
  "overrides": {"https://mirror/123.zip": "C:/PrismData/uploads/40/BOQ.xlsx"},
  "refresh_urls": []
}
```

- `indexes` restricts a file to the listed records. Retry and reprocess runs use it.
- `known` maps `dedup_key → {content_hash, attachment_status, engine_fingerprint, tender_id}` and drives the incremental `unchanged` skip.

## `record` event

```json
{"type":"record","v":1,"file":"eu_tedeuropa_2026.json","document_id":21,"index":7,
 "script_name":"eu_tedeuropa_ca","family":"eu_tedeuropa","kind":"ca",
 "dedup_key":"eu_tedeuropa_ca|https://ted.europa.eu/...","content_hash":"5f1c…","engine_fingerprint":"d268…",
 "outcome":"review","record_json":"{…engine output, notice_text = \"@@PRISM:NOTICE_TEXT@@\"…}",
 "notice_text_mode":"reconstruct","attachment_text":"",
 "review_reasons":[{"field":"notice_title","reason":"needs_translation","severity":"review","detail":"language HR: …"}],
 "notes":[], "attachment":{"status":"not_required","detail":""},
 "fetches":[{"url":"…","source":"cache","status":"ok","detail":"cached","from_cache":true,"size":69171,"sha256":"…","cache_file":"9f…pdf"}],
 "duration_ms":143}
```

**Outcomes**

- `valid` and `review` carry `record_json`.
- `failed` carries `error`.
- `duplicate` carries `duplicate_of`.
- `unchanged` carries `tender_id`.

**Guarantee:** every input record yields exactly one event. `finished.pending` counts the records that were never started because of a cancel.

## Cancellation
The API writes `cancel\n` on stdin. The runtime stops starting new records, lets in-flight ones finish, and emits `finished` with `cancelled: true`. If the process is still alive after 10 s, the API runs `taskkill /PID … /T /F`, because the Windows venv `python.exe` is a launcher with a child interpreter.
