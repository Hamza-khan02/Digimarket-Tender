# PRISM operations runbook

## Start and stop
```powershell
npm run dev                          # development: API (watch) + console
$env:NODE_ENV="production"; npm start -w @prism/api   # production API (SERVE_CONSOLE=true to also serve apps/console/dist)
```

Probes:

- `GET /healthz` checks that the process is alive.
- `GET /readyz` checks the database.

**Without a reachable, migrated database the API still starts.** It runs degraded:

- `/healthz` answers 200 and `/readyz` answers 503.
- Every `/api/v1` route answers `503 DATABASE_UNAVAILABLE` (SQL Server unreachable or login refused) or `503 DATABASE_NOT_MIGRATED` (connected, but no tables), with `Retry-After: 10`.
- The console's sign-in page shows the reason and rechecks every 10 seconds.
- The API retries in the background (5 → 30 s back-off), logs the reason once and then every 5 minutes, and starts the orchestrator and schedulers as soon as the database is ready. No restart is needed after installing SQL Server or running `npm run db:migrate`.

`npm run dev` first runs `scripts/ensure-env.mjs`. It creates `apps/api/.env` from `.env.example` with fresh random secrets if the file is missing, fills only empty secrets, and lists what still needs your input. It never overwrites a value you set.

**System Settings → System** shows:

- SQL Server, runtime, storage and orchestrator status
- live real-time connections
- the AI assistant card: assistant and LiteLLM Gateway status, models, and the AI switch

## Daily operation
1. **Data Ingestion:** upload the scrapers' JSON exports, all files of a crawl together. Enter the portal's listing count (or paste a manifest) to get a missing-notice report.
2. **Pipeline Runs:** watch the ledger. A `completed_with_errors` run lists the failed records; **Retry** reprocesses only failed and pending ones.
3. **Review Queue:** filter by reason, then fix, translate, approve or reject.
4. **Validated Tenders → Export → Engine JSON:** produces the `out/valid` format for the S3 hand-off.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| AI Assistant: **Assistant not installed** | `services/ai-assistant/.venv` missing | `npm run assistant:setup`, then restart `npm run dev` |
| AI Assistant: **Starting…** for more than a minute, or **The assistant stopped** | Python error at start-up, or port 8100 in use | Read `STORAGE_DIR/logs/assistant.log`; free port 8100 or set `ASSISTANT_PORT`. PRISM restarts the assistant by itself (5/10/30 s) |
| AI Assistant: **Rules-only: … no provider key yet** | `services/ai-assistant/gateway/.env` has no provider key and Ollama is not running | Add `GEMINI_API_KEY` (or OpenRouter / Anthropic), or start Ollama, then restart `npm run dev` |
| AI Assistant: **LiteLLM Gateway is not running** | Gateway failed to start (bad `gateway/config.yaml`, port 4400 in use) | Check `assistant.log`; fix the config or set `ASSISTANT_GATEWAY_PORT`; or point `ASSISTANT_GATEWAY_URL`/`ASSISTANT_GATEWAY_KEY` at your own gateway |
| API exits at once: "Invalid PRISM API configuration" | `apps/api/.env` missing or incomplete | `npm run env:init` (or just `npm run dev`) creates it with random secrets; set `ENGINE_HOME` if the engine lives elsewhere |
| Sign-in page: **Database offline** / API log: "No SQL Server answering at localhost:1433" | SQL Server not installed, service stopped, TCP/IP disabled or a different port | Install SQL Server Express (README §3); start *SQL Server (SQLEXPRESS)*; enable TCP/IP on port 1433; with dynamic ports set `DB_INSTANCE=SQLEXPRESS` and start SQL Browser. The API reconnects by itself |
| Sign-in page: **Database offline** / API log: "rejected the login" or "DB_PASSWORD is empty" | Bootstrap not run, or a different password in `.env` | Run `database/bootstrap.sql`, then put the same `prism_app` password in `DB_PASSWORD` (`node --watch` restarts the API when `.env` changes) |
| Sign-in page: **Database not set up yet** | Connected, but the migrations were not applied | `npm run db:migrate`; the API notices within 30 seconds |
| Sign-in page: **PRISM API not running** | The API process crashed or is not started | Read the `[api]` lines in the `npm run dev` terminal; `port 4000 is already in use` means a second API is running |
| Run fails with "cannot start the extraction runtime" | Runtime venv missing | `npm run runtime:setup`; check `PYTHON_BIN` and `ENGINE_HOME` |
| Run fails with `EngineNotFound` | `ENGINE_HOME` wrong | Point it at the folder that contains `config/schema.json` |
| Attachment status **archived** | The S3 object is in Glacier (`InvalidObjectState`) | Restore it in S3, or upload the file on the tender's Attachments tab (auto-reprocess) |
| Attachment status **blocked** | Portal refused (401/403/429, possibly CAPTCHA) or the egress guard blocked an internal address | Download in a browser and upload manually; for geo-blocks use an authorised `RUNTIME_HTTPS_PROXY` |
| Attachment status **scanned** | NIT PDF without a text layer | Set `OCR_ENABLED=true` with Tesseract and `pytesseract` installed in the runtime venv, or review manually |
| Many tenders `source_changed_after_manual_review` | A new crawl differs from records you edited | Open the tender → Overview → **Compare**, then accept the new extraction or keep your edits |
| `PRECONDITION_FAILED (412)` when saving | Someone saved the tender in the meantime | Reload; your form shows their values; reapply your change |
| EBUSY / file-locked errors | Storage inside a synced OneDrive folder | Keep `STORAGE_DIR` outside OneDrive (default `C:\PrismData`) |

## Engine integrity check
```powershell
cd services/extraction-runtime
py -3.12 -I -B scripts/engine_manifest.py verify "<ENGINE_HOME>" .engine-baseline.json   # "engine unchanged: N files verified"
.venv\Scripts\python -B -m pytest -m gold      # equivalence with the engine on the 630 sample records
```

## Backups and retention
- **SQL Server:** a daily full backup plus transaction-log backups (SSMS → Maintenance Plans). Express has no Agent, so use Windows Task Scheduler with `sqlcmd -Q "BACKUP DATABASE Prism TO DISK='D:\\Backups\\Prism.bak' WITH INIT, COMPRESSION"`.
- **`STORAGE_DIR/uploads`:** back it up with the database, because the original exports are the replay source for retries.
- **Extraction results:** the newest `retention.resultsPerTender` results (default 5) are kept per tender, plus every result still referenced.
- **Housekeeping:** every 10 minutes it purges expired token revocations, refresh tokens older than 30 days, and stale upload temp files.

## Adding a portal
1. In the engine, add a profile YAML and an extractor module, following the engine's README.
2. In PRISM, run **Source Registry → Sync from engine profiles** (admin).
3. Upload that portal's exports. Records with an unknown `script_name` are routed to review with `unknown_source`.
