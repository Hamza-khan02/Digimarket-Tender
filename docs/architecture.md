# PRISM architecture

## C4 · System context

```mermaid
flowchart LR
  reviewer([Reviewer / Admin / Viewer]) -->|HTTPS, browser| prism[PRISM platform]
  scrapers[[Existing DGMarket scrapers]] -->|JSON exports, uploaded| prism
  prism -->|attachment downloads, egress-guarded| portals[(Procurement portals<br/>IREPS · Mahatenders · TED · FTS · Marchés Online)]
  prism -->|engine-shaped JSON export| s3[(Client S3 / Athena<br/>downstream, out of scope)]
```

PRISM does not crawl portals. It ingests the scrapers' exports, runs the DGMarket engine on them, and adds the operational layer the engine lacks: a database, user accounts, human review, auditability and monitoring.

## C4 · Containers

```mermaid
flowchart TB
  subgraph Browser
    console[PRISM Console<br/>React 19 · Vite · Tailwind v4]
  end
  subgraph Server
    api[PRISM API · control plane<br/>Express 5 modular monolith]
    orchestrator[ExtractionOrchestrator<br/>DB-backed queue]
    runtime[PRISM Extraction Runtime · data plane<br/>Python 3.12 · prism_extractor]
    engine[DGMarket engine<br/>tender_extractor · read-only]
    storage[(STORAGE_DIR<br/>uploads · attachment cache · run files · logs)]
  end
  db[(SQL Server Express<br/>Prism)]
  console -- "REST /api/v1 · cookies · CSRF" --> api
  api -- "SSE /api/v1/events" --> console
  api --> db
  api --> orchestrator
  orchestrator -- "spawn · JSONL over stdio" --> runtime
  runtime -- "import" --> engine
  runtime --> storage
  api --> storage
```

| Container | Responsibility | Key decisions |
|---|---|---|
| Console | All screens, theme engine, real-time UI | Lazy routes; in-house design system; validated chart palette ([ADR-0005](adr/0005-server-sent-events-for-realtime.md)) |
| API (control plane) | Auth, RBAC, workflows, persistence, exports, OpenAPI | Modular monolith with one module per domain; RFC 9457 errors; route builder that also produces the OpenAPI spec |
| Orchestrator | Queue claim, runtime lifecycle, ledger | `UPDLOCK, READPAST` competing consumers ([ADR-0002](adr/0002-database-backed-work-queue.md)) |
| Runtime (data plane) | Runs the engine; emits one event per record | Engine imported via a `.pth` file and never modified ([ADR-0003](adr/0003-preserve-engine-no-rewrite.md)) |
| SQL Server | System of record | Seven schemas as bounded contexts with least-privilege grants ([ADR-0006](adr/0006-sql-schemas-as-bounded-contexts.md)) |

## API module map

```
core/        config · db · http (problem, toolkit, route-builder) · security · logging · storage
domain/      tender-projector · attachment-classifier · review-policy · export-formatter   (pure functions)
orchestration/ extraction-orchestrator · worker-bridge · result-ingestor · run-reconciler
modules/     auth · users · ingestion · pipeline · tenders · review · collaboration · workspace
             analytics · registry · notifications · realtime · audit · system
jobs/        schedulers (housekeeping, watchlist alerts, health checks)
```

Dependency rule: `modules` and `orchestration` depend on `core` and `domain`; `domain` depends on nothing. Every route is declared through `routeTable()`, which wires the middleware in a fixed order (authorize → rate limit → upload → validate) and records the zod schemas for the OpenAPI document.

## Extraction run sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as Reviewer
  participant API as PRISM API
  participant DB as SQL Server
  participant O as Orchestrator
  participant R as Runtime (Python)
  U->>API: POST /documents/upload (JSON exports)
  API->>API: magic bytes, size, JSON shape
  API->>DB: ingest.Documents + bulk ingest.RawRecords (one transaction)
  U->>API: POST /extraction/start {documentIds}
  API->>DB: pipeline.Runs + RunDocuments + RunItems (status queued)
  O->>DB: claim (UPDLOCK, READPAST, FIFO)
  O->>O: write run.json + known.json
  O->>R: spawn python -m prism_extractor extract --spec run.json
  loop every input record
    R->>R: dedup_key / content_hash / unchanged check
    R->>R: process_record() (engine, rules-only)
    R-->>O: {"type":"record", outcome, record_json, ...}
  end
  O->>DB: batches of 25: results, tender upsert, issues, CPVs, attachments, ledger
  O-->>U: SSE run.progress
  R-->>O: {"type":"finished", counts}
  O->>DB: RunReconciler (invariant, expected count, manifest) → run status
  O-->>U: SSE run.finished + notification
```

## Data model (by schema)

| Schema | Tables |
|---|---|
| `iam` | Roles, Users, RefreshTokens, RevokedAccessTokens, MfaRecoveryCodes |
| `registry` | Sources, SourceHealthChecks, Glossary |
| `ingest` | Documents, RawRecords (notice text stored once, gzip) |
| `pipeline` | Runs, RunDocuments, RunItems (the ledger), ExtractionResults |
| `tender` | Tenders, TenderCpvs, ValidationIssues, Attachments, Revisions, Comments, CommentMentions, Annotations |
| `workspace` | UserPreferences, SavedViews, Watchlist |
| `ops` | AuditLog, Notifications, Settings, SchemaMigrations |

**Lossless records.**

- Python serialises each record once, and the API stores that JSON text byte-for-byte. Node never re-stringifies it, so `0.0` stays `0.0` and key order is preserved.
- `notice_text` is replaced by a placeholder and stored once in `ingest.RawRecords`.
- Exports splice it back exactly as `pipeline.py` composed it: `raw + "\n" + attachment text`.

**Concurrency.**

- `tender.Tenders.RowVer` (ROWVERSION) is exposed as an HTTP ETag. Edits and decisions require `If-Match`; a stale save gets **412**, and a missing header gets **428**.
- Background re-extractions never overwrite human edits. A different result is kept aside with a `source_changed_after_manual_review` issue, and the reviewer can compare and accept it.

## Deployment shape

- **Single host.** One API process and one SQL Server Express instance.
  - `MAX_CONCURRENT_RUNS` defaults to 1, because PDF parsing is CPU-bound.
  - Within a run, the runtime downloads with `WORKER_THREADS`.
- **Scaling out.**
  - The queue already supports several API instances (`READPAST`).
  - The SSE fan-out and the presence registry are in-memory. They would move to a shared broker; see [ADR-0005](adr/0005-server-sent-events-for-realtime.md).
- **Optional single origin in production.** With `SERVE_CONSOLE=true` the API serves `apps/console/dist`, so a single origin and one TLS certificate are enough.
