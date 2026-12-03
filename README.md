# PRISM — Procurement Record Ingestion, Structuring & Monitoring

PRISM turns raw tender data into structured, validated records. It is a web platform built around the DGMarket tender extraction engine:

- **React 19 console** for operators and reviewers
- **Node.js / Express API** that owns authentication, the job queue and all business workflows
- **Microsoft SQL Server** for every record, decision and audit event
- **Python extraction runtime** that runs the existing engine's real logic, unchanged

```
PRISM Console (React 19 + Vite)  ──HTTPS · cookies · SSE──►  PRISM API (Express 5, control plane)  ──mssql──►  SQL Server Express
                                                                │ spawn · JSON Lines over stdio
                                                                ▼
                                          PRISM Extraction Runtime (Python, data plane)
                                                                │ imports (read-only)
                                                                ▼
                                          DGMarket engine `tender_extractor`  (never modified)
```

**Verified results.** The equivalence test runs the engine's own path and PRISM's runtime on the client's **630 sample records**. Every record gets the same routing and the same output record. The ledger accounts for all 630: 567 processed and 63 re-crawled duplicates.

---

## 1. Folder structure

```
prism/
├── apps/
│   ├── console/                     @prism/console - React 19 + Vite + Tailwind v4
│   │   ├── public/theme-init.js     applies the saved theme before first paint (no flash)
│   │   └── src/
│   │       ├── app/                 App.jsx (routes + guards), providers/ (auth, theme, toast, realtime, page meta)
│   │       ├── layouts/             AppShell (sidebar, topbar, bottom nav), NotificationCenter, CommandPalette, ThemePicker, IdleGuard
│   │       ├── features/            auth, dashboard, tenders (+tabs), review, ingestion, pipeline, workspace, sources, reports, users, settings, annotations, assistant
│   │       ├── shared/              ui/ (design system + charts), api/ (http client + endpoints), hooks/, lib/ (format, status vocabulary)
│   │       └── test/                vitest + Testing Library
│   └── api/                         @prism/api - Express 5 modular monolith
│       ├── src/
│       │   ├── core/                config (zod env), db (pool, transactions), http (RFC 9457, route builder/OpenAPI), security, logging, storage
│       │   ├── modules/<domain>/    auth, users, tenders, review, ingestion, pipeline, analytics, registry, collaboration, workspace, notifications, realtime, audit, system, assistant
│       │   ├── orchestration/       ExtractionOrchestrator (DB queue), WorkerBridge (Python), ResultIngestor, RunReconciler
│       │   ├── domain/              TenderProjector, AttachmentFailureClassifier, ReviewPolicy, ExportFormatter (pure, unit-tested)
│       │   ├── jobs/                schedulers (housekeeping, watchlist alerts, health checks)
│       │   ├── app.js               composition root
│       │   └── server.js            process entry point
│       ├── scripts/                 migrate.js, seed-admin.js, export-openapi.js
│       └── tests/                   unit/ (87 tests) + integration/ (SQL Server + runtime)
├── services/extraction-runtime/     prism_extractor - Python data plane
│   ├── prism_extractor/             runtime, wire_protocol, instrumented_fetcher, egress_guard, document_inspector, record_services, catalog
│   ├── scripts/                     setup_env.py (venv pinned to the engine), engine_manifest.py (integrity check)
│   └── tests/                       36 unit tests + 3 gold equivalence tests (630 records)
├── services/ai-assistant/           DGMarket AI assistant (FastAPI sidecar, started by the API) + LiteLLM Gateway config
├── database/                        bootstrap.sql, migrations/V001-V005, schema.sql (generated), seed.sql
├── e2e/                             Playwright UI tests (every page × 6 widths, 7 themes × light/dark, axe)
├── docs/                            architecture, ADRs, security, wire protocol, API, runbook, challenges
└── scripts/                         runtime.mjs, assistant.mjs, build-schema.mjs
```

The folders from the original spec map to this layout as follows:

- `controllers`, `routes`, `services`, `models` and `validators` live together inside each `modules/<domain>/`, in route, service, repository and zod-schema files.
- `middleware` is in `core/http` and `core/security`.
- `jobs` became `orchestration/` and `jobs/`.

## 2. Installation

Prerequisites:

- Node.js ≥ 20.19 (developed on Node 26)
- Python 3.12, launched with `py -3.12` on Windows
- SQL Server Express 2025 (2022 also works) and SSMS
- The DGMarket engine folder on disk

```powershell
cd prism
npm install                    # installs the API, console and dev tooling (npm workspaces)
npm run runtime:setup          # creates services/extraction-runtime/.venv with the engine's exact package versions
npx playwright install chromium   # only for the end-to-end UI tests
```

`runtime:setup` does not touch the engine folder:

- It reads the engine's package versions with `pip freeze`.
- It points Python at `ENGINE_HOME\src` with a `.pth` file. It does **not** use `pip install -e`, because that would write `*.egg-info` into the engine.

## 3. SQL Server database

### Quick setup (two commands)

1. Open **PowerShell as administrator** in the `prism` folder and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-sqlserver.ps1
   ```
   This takes 5–10 minutes. The script:
   - downloads SQL Server 2025 Express from Microsoft and checks its SHA-256 and signature
   - installs the `SQLEXPRESS` instance with mixed-mode authentication, and makes you its administrator
   - enables TCP/IP on port 1433
   - saves a random `sa` password to `C:\PrismData\secrets\sqlserver-sa.txt`, readable only by you
2. In a **normal** terminal, run:
   ```powershell
   npm run db:setup
   ```
   This needs no administrator rights. It:
   - creates the `Prism` and `Prism_Test` databases, the `prism_app` and `prism_migrator` logins, the schemas and the grants
   - writes the generated login passwords into `apps/api/.env`
   - applies the migrations
   - creates Admin, Reviewer and Viewer accounts and prints their one-time passwords

The running API reconnects by itself. Optionally, install **SSMS** and connect to `localhost\SQLEXPRESS` with Windows authentication.

### Manual setup

1. **Install SQL Server Express.** Choose **Mixed Mode** authentication and set an `sa` password. Then install **SSMS**.
2. **Enable TCP/IP.** In SQL Server Configuration Manager, go to *SQL Server Network Configuration → Protocols for SQLEXPRESS*. Enable **TCP/IP**, open its properties, and on the **IP Addresses** tab set **IPAll → TCP Port = 1433** (clear *TCP Dynamic Ports*). Restart the *SQL Server (SQLEXPRESS)* service.
3. **Run the bootstrap script.** In SSMS, connect as `sa`, open **`database/bootstrap.sql`** and change the two passwords at the top. Execute it. It creates:
   - the databases `Prism` and `Prism_Test`
   - the login `prism_migrator`, which runs schema changes (`db_owner`)
   - the login `prism_app`, which can **only** read and write data
   - the seven schemas: `iam`, `registry`, `ingest`, `pipeline`, `tender`, `workspace`, `ops`
4. **Create the tables:**
   ```powershell
   npm run db:migrate                              # applies database/migrations/V001..V004 + seed.sql to Prism
   npm run db:migrate -- -- --database Prism_Test  # optional: the integration-test database
   ```
   Applied migrations are checksummed; editing an applied file is refused as drift. If you prefer SSMS, run `database/schema.sql` and then `database/seed.sql`.

## 4. Environment variables

`npm run dev` creates **`apps/api/.env`** for you the first time: it copies `apps/api/.env.example`, generates fresh random secrets, and lists what still needs your input (`DB_PASSWORD`, `DB_MIGRATOR_PASSWORD`, the `SEED_*` accounts). Run `npm run env:init` to do this without starting the servers. It never overwrites a value you set, and git ignores `.env`. To generate a secret yourself:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

| Variable | Purpose |
|---|---|
| `DB_SERVER`, `DB_PORT`, `DB_NAME` | SQL Server location (`localhost`, `1433`, `Prism`) |
| `DB_USER` / `DB_PASSWORD` | `prism_app`, the least-privilege runtime login |
| `DB_MIGRATOR_USER` / `DB_MIGRATOR_PASSWORD` | `prism_migrator`, used only by `npm run db:migrate` |
| `DB_ENCRYPT`, `DB_TRUST_CERT` | TLS to SQL Server (`true`/`true` for a local self-signed certificate) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET` | ≥ 32 random characters each; placeholders are refused at startup |
| `DATA_ENCRYPTION_KEY` | 32 bytes (base64 or hex); encrypts TOTP secrets with AES-256-GCM |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `SESSION_IDLE_MINUTES` | Session lifetimes (`15m`, `7d`, `30`) |
| `LOGIN_MAX_ATTEMPTS`, `LOCKOUT_MINUTES`, `REQUIRE_MFA_FOR_ADMIN` | Account lockout and mandatory admin 2FA |
| `ENGINE_HOME` | Path of the DGMarket engine folder |
| `STORAGE_DIR` | Uploads, attachment cache, run files and logs. Default `C:\PrismData`, deliberately outside OneDrive |
| `PYTHON_BIN`, `RUNTIME_DIR` | The runtime venv (defaults work) |
| `MAX_CONCURRENT_RUNS`, `WORKER_THREADS`, `RUN_INACTIVITY_TIMEOUT_MIN` | Throughput and safety limits |
| `OCR_ENABLED`, `AI_PROVIDER` | Optional OCR (needs Tesseract); AI stays `none` (rules-only) |
| `RUNTIME_HTTPS_PROXY` | Optional *authorised* proxy for geo-restricted downloads |
| `CORS_ORIGIN` | The console origin (`http://localhost:5173`) |

## 5. Run the backend

```powershell
npm run dev -w @prism/api       # http://127.0.0.1:4000  (watch mode)
# production: NODE_ENV=production npm start   (set SERVE_CONSOLE=true to serve the built console from the API)
```

Until SQL Server is reachable and migrated, the API still starts in a degraded mode. Data routes answer `503` with the reason, and the sign-in page shows it, for example *Database offline: no SQL Server answering at localhost:1433*. The API reconnects by itself once the database is ready, so no restart is needed.

The API documentation is available at **`/api/docs`** (Swagger UI, development only) and `/api/v1/openapi.json` (OpenAPI 3.1, generated from the same zod schemas that validate requests). Probes: `/healthz`, `/readyz`.

## 6. Run the frontend

```powershell
npm run dev -w @prism/console   # http://localhost:5173  (/api is proxied to the API: same-origin cookies)
npm run dev                     # API + console together
npm run build                   # production build of the console
```

## 7. First accounts (no hard-coded credentials)

Put **your own** values in `apps/api/.env`:

```
SEED_ADMIN_EMAIL=you@yourcompany.com
SEED_ADMIN_PASSWORD=<a strong password: 12+ chars, 3 character classes>
SEED_REVIEWER_EMAIL=... / SEED_REVIEWER_PASSWORD=...   # optional
SEED_VIEWER_EMAIL=...   / SEED_VIEWER_PASSWORD=...     # optional
```

```powershell
npm run seed:admin
```

What happens at first sign-in:

1. Seeded users must **choose a new password**.
2. Administrators must then **enrol two-factor authentication** with an authenticator app, and they receive one-time recovery codes.

Further users are created in **Identity & Access**. Each new user gets a one-time temporary password.

**Forgotten password.** An administrator opens **Identity & Access**, selects the user and clicks **Reset password**. The user receives a new one-time password and is unlocked. If the administrator is the one locked out, run this on the server:

```powershell
npm run user:reset-password                                   # list the accounts
npm run user:reset-password -- admin@prism.local              # new one-time password, unlock, end sessions
npm run user:reset-password -- admin@prism.local --reset-mfa  # also remove 2FA (lost phone)
```

Passwords are stored only as bcrypt hashes in `iam.Users.PasswordHash`. Nobody can read them back, and setting them by hand in SSMS doesn't work.

| Role | Can |
|---|---|
| Admin | Everything: users, sources, settings, audit log, deletes |
| Reviewer | Upload, run extraction, edit, approve and reject, assign, comment, draw, export |
| Viewer | Read everything and export |

## 8. How the platform works

### End-to-end flow

1. **Data Ingestion.**
   - Upload one or more scraper exports (JSON arrays of records).
   - Each file's type is decided by its **magic bytes**, not its name.
   - Only the engine's five input fields are kept: `notice_text, notice_url, attachments, script_name, crawled_at`.
   - The notice text is stored once, gzip-compressed. SSMS can read it with `CAST(DECOMPRESS(NoticeTextZ) AS NVARCHAR(MAX))`.
2. **Pipeline Run.**
   - Selected exports become **one run** in a database-backed queue (`UPDLOCK, READPAST`, FIFO).
   - The orchestrator spawns the Python runtime, which:
     - loads the files with the engine's loader;
     - de-duplicates re-crawls across all of them with the engine's `dedup_key`;
     - skips **unchanged** records (same content, same engine fingerprint, good attachment status);
     - calls `pipeline.process_record()` for the rest;
     - streams one JSON event per record.
3. **Persistence.**
   - Results are written in batches, 25 per transaction.
   - New tenders are inserted.
   - Machine-owned tenders are updated.
   - Tenders a human has edited are **never overwritten silently**. The new extraction is kept aside, and the tender returns to review with a diff.
4. **Ledger.**
   - Every input record ends up as `valid | review | failed | duplicate | unchanged | pending`.
   - The run checks the invariant `total = sum(outcomes)`.
   - An expected count or a manifest of notice IDs produces a list of **missing notices**.
5. **Review Queue** (human-in-the-loop):
   - Reviewers see the exact schema errors and business-rule reasons, with the affected fields highlighted.
   - They correct fields (revalidated by the **engine's own** `validate_record`) and translate non-English notices in a side-by-side workspace with a glossary.
   - Saves use optimistic concurrency (`ETag` / `If-Match`, so a stale save gets 412).
   - They then approve or reject. Every change is a revision with before and after values.
6. **Validated Tenders**: valid plus approved. They can be exported as CSV, XLSX, or **engine-shaped JSON**. The JSON is the `out/valid` format, with notice text spliced back losslessly, ready for the S3 hand-off.

### DGMarket AI Assistant

Click **✨ AI Assistant** in the top bar (Admin and Reviewer), press Ctrl+K → *Ask the AI assistant*, or open **Operate → AI Assistant** for the full page with chat history.

- **Five inputs:**
  - Fill in `notice_text`, `notice_url`, `attachments`, `script_name` and `crawled_at`, or click **Fill from a scraper file** and pick a record from a scraper JSON (for example `samples/*.json`).
  - **Extract tender** returns the validated 72-field record: a Valid / Needs review badge, then JSON, Fields, Review and Documents tabs, with AI and DOC markers.
  - **Copy JSON** and **Download JSON** give the complete engine output.
- **Chat:**
  - Paste a notice page, attach scraper JSON, a PDF, Word or image file, or a ZIP, or type inputs as `notice_url: …` lines.
  - Replies stream in. The assistant asks for a missing source with clickable chips.
  - Multi-record files run as a batch with live progress and a zip of `valid/` and `review/` files.
  - Chats are private to each user.
- **Setup, once:** `npm run assistant:setup`. After that, `npm run dev` starts the assistant (and, with AI on, the LiteLLM Gateway) together with the API.
- **AI through your LiteLLM Gateway:**
  1. Put a provider key in `services/ai-assistant/gateway/.env` (`GEMINI_API_KEY`, `OPENROUTER_API_KEY` or `ANTHROPIC_API_KEY`), or run Ollama.
  2. Set `AI_PROVIDER=litellm` in `apps/api/.env`.
  3. Switch on **Settings → System → Use AI in the assistant**.

  Without all three, the assistant runs **rules-only** (engine rules, attachment reading and OCR) and the banner says why. Provider keys never leave the gateway process. Details: `services/ai-assistant/README.md`, ADR-0007.

### The engine's challenges and how PRISM handles them

| Priority | Challenge | Handling |
|---|---|---|
| 🔴 1 | Data hidden in PDF/Excel | The engine's IREPS NIT and Mahatenders BOQ parsers run per tender, and each attachment's outcome is stored. **Inspect** reads any PDF/XLS/ZIP and proposes values with page and evidence; a reviewer applies them as audited revisions. OCR is optional. |
| 🔴 2 | Attachments missing or linked to the wrong tender | Attachments are bound to the tender by a foreign key and get a classified status (archived, blocked, scanned…). Retry, forced re-download, and **manual upload of the correct file**, followed by an automatic reprocess. A warning appears when the same file (SHA-256) is attached to two tenders. Corrigenda are linked. |
| 🔴 3 | Translation | Original and English text are stored side by side. A translation workspace and a glossary help reviewers. AI stays off until explicitly approved and configured. |
| 🟡 4 | Missing tenders | One event per input record, the reconciliation ledger, expected counts and manifests, and retries of failed or pending records only. |
| 🟡 5 | Slow processing | Incremental runs (unchanged records skipped), threaded downloads, batched transactions and bulk inserts. |
| 🟢 6 | CAPTCHA | Detected as `blocked`; a person uploads the file instead; sources can be set to an official API or RSS. **No CAPTCHA solving.** |
| 🟢 7 | VPN / geo-blocking | Source health checks with history, a region note, an authorised proxy setting, and manual upload as the fallback. |

### Security in brief

- Short-lived access tokens with **rotating refresh tokens and reuse detection**.
- **TOTP 2FA**, mandatory for administrators.
- Account lockout, a strong password policy and an idle timeout.
- Session-bound **double-submit CSRF** tokens.
- Deny-by-default role checks.
- **Strict CSP**, HSTS and related headers.
- Rate limits.
- Zero-trust uploads.
- An **egress guard** that blocks requests to internal addresses (SSRF) in both Python and Node.
- Parameterised SQL with allow-listed sorting.
- Formula-injection-safe exports.
- Audit logging with secret redaction.
- Least-privilege database logins.

See [docs/security.md](docs/security.md).

### Tests

```powershell
npm run test:runtime             # Python: 36 unit tests  (add -- --gold for the 630-record equivalence test, ~4 min)
npm run test -w @prism/api       # API: 87 unit tests (domain, security, RBAC matrix, worker bridge, HTTP contract)
$env:PRISM_DB_TESTS="1"; npm run test -w @prism/api   # + SQL Server integration (real runtime, ledger, ETag, lockout, refresh reuse)
npm run test -w @prism/console   # console unit tests
npm run test:e2e                 # Playwright: every page × 6 widths, 7 themes × light/dark with axe, interactions
```

Engine integrity check, run before and after any work:

```powershell
cd services/extraction-runtime
py -3.12 -I -B scripts/engine_manifest.py verify "<ENGINE_HOME>" .engine-baseline.json
```

More: [Architecture](docs/architecture.md) · [ADRs](docs/adr) · [Wire protocol](docs/wire-protocol.md) · [API](docs/api.md) · [Runbook](docs/runbook.md) · [Challenges](docs/challenges.md)
