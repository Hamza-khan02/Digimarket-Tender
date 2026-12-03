# The seven operational challenges

This covers each challenge raised for the DGMarket pipeline: what the engine already did, what PRISM adds, and where the limits are. Scope decision: PRISM **ingests scraper exports**. It does not crawl portals, and it never solves CAPTCHAs.

## 🔴 1 · Tender details missing (data hidden in PDF/Excel)
- **Engine:**
  - IREPS NIT PDF parsing (items, EMD, contract duration, eligibility) with pdfplumber and line-break repair.
  - Mahatenders ZIP → BOQ workbook parsing (`.xls` and `.xlsx`), which fills `est_amount` when the page says "NA".
- **PRISM:**
  - Every attachment's outcome is stored per tender in `tender.Attachments`: status, detail, SHA-256, attempts.
  - **Inspect** runs the engine's own parsers on any uploaded PDF, ZIP or workbook. It returns the text, the BOQ table and **candidate values with page and evidence**. Amounts are normalised by the engine's `parse_amount`, so Indian grouping like `50,00,000` becomes `5000000`.
  - A reviewer applies a candidate explicitly. It is recorded as a revision together with its evidence. Nothing is invented and nothing is applied automatically.
  - **Optional OCR** (`OCR_ENABLED`, Tesseract): scanned NIT PDFs get OCR text stored as a preview for reviewers. It is never merged into fields.
- **Limits:** generic PDF candidates come from labelled patterns, not from a model. LLM extraction stays behind the disabled AI slot.

## 🔴 2 · Attachments not downloaded, or linked to the wrong tender
- **Engine:** a download cache keyed by URL SHA-1; 3 attempts with back-off; permanent failure on most 4xx responses; a size cap; http(s) only.
- **PRISM:**
  - **Correct binding:** attachments are bound to their tender by a foreign key (`TenderId`), never by file name. A warning appears when the same file (SHA-256) is attached to two tenders.
  - **Classified failures:** each failure gets a status with plain-language guidance:
    - `archived`: S3 Glacier (`InvalidObjectState`); 43 sample BOQs are in this state
    - `blocked`: 401/403/429, or the egress guard
    - `scanned`, `unreadable`, `no_boq`
  - **Recovery:** **Retry**, **force re-download** (the old copy is restored if the new download fails), and **manual upload** of the correct file for that URL. A manual upload automatically queues a reprocess, which fixes archived or blocked documents without touching the engine.
  - **Corrigenda:** IREPS amendments are linked automatically (only on a unique match of family, notice number and organisation, published on or after the parent). The parent's processable attachments are queued for re-download. Other sources get a "Link parent tender" action.
  - **Fresh retries:** every run uses a fresh fetcher, so failures remembered by an earlier run never block a retry.

## 🔴 3 · Translation
- **Engine:** with AI off, non-English notices get the review reason `needs_translation`. `main_language` comes from the profile or from the TED page.
- **PRISM:**
  - Original and English text are stored side by side (`local_title` / `notice_title`, `local_description` / `notice_summary_english`).
  - A **translation workspace** in the review queue shows the original with **glossary terms highlighted**: the English rendering, or "keep as is" for names such as BOAMP. Editing the English title or summary resolves `needs_translation` automatically.
  - **AI translation is off** and needs two switches: an approved `AI_PROVIDER` and the admin setting. No public tender text leaves the server.

## 🟡 4 · Tenders missing from the website crawl
- **Ledger:** every input record produces exactly one runtime event, and every run checks `total = valid + review + failed + duplicate + unchanged + pending`. Nothing is dropped silently.
- **Expected count / manifest:** per upload, enter the portal's listing count, or paste the notice IDs/URLs the listing showed. The run reports the gap and **lists the missing notices**.
- **Targeted retries:** a retry covers only the failed and never-started records.
- **Limits:** portal pagination and session handling live in the scrapers. PRISM makes their gaps visible and measurable.

## 🟡 5 · Slow processing
- **Incremental runs:** a record is skipped as `unchanged` when its content hash, attachment status and engine fingerprint match the previous run. A re-upload of the same crawl processes nothing.
- **Concurrency:** threaded attachment downloads (`WORKER_THREADS`) with the engine's polite per-host pause. Run concurrency is bounded (`MAX_CONCURRENT_RUNS`).
- **Throughput:** batched transactional writes (25 records per transaction) and bulk inserts of raw records. The measured throughput appears on each run and in Reports.

## 🟢 6 · CAPTCHA
- **Detection:** CAPTCHA and refusals show up as `blocked`, and the guidance tells the operator to download the file in a browser and upload it.
- **Prefer official access:** the source registry records each portal's access method (official API, RSS, scraper export or mirror), so official channels can be preferred.
- **Out of scope:** solving or bypassing CAPTCHAs. The fix is legitimate access.

## 🟢 7 · VPN / geo-restriction
- **Health checks:** server-side checks of each portal (status, latency, history), on demand and on a schedule, through the same egress guard.
- **Documented restrictions:** a `RequiresRegion` field records geo-restricted portals.
- **Proxy:** `RUNTIME_HTTPS_PROXY` routes attachment downloads through an **authorised** regional proxy, honoured by httpx.
- **Fallback:** manual upload of the document.
