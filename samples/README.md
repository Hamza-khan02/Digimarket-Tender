# Sample files for Data Ingestion

Small, real files for trying PRISM. They are not invented data. Each JSON file holds 5 records cut from the DGMarket engine's own sample exports (`DG Market Extraction/data/gold/input_matchbox_ai/`), keeping only the 5 fields a scraper export contains: `notice_text`, `notice_url`, `attachments`, `script_name` and `crawled_at`.

| File | Portal | Upload as | Result on a fresh database |
|---|---|---|---|
| `gb_findtenserv_spn_sample.json` | Find a Tender (UK) | Scraper exports | 5 valid |
| `in_mahatenders_sample.json` | Mahatenders (India) | Scraper exports | 5 valid (3 open tenders, 2 awards). The 3 open tenders note `attachment_failed`: the portal archived their BOQ files |
| `in_ireps_spn_sample.json` | IREPS, Indian Railways | Scraper exports | 5 to review: `cpv_needs_classification`, `value_not_published`. Their tender PDFs are parsed offline from the engine's cache |
| `eu_tedeuropa_sample.json` | TED (EU) | Scraper exports | 5 to review: `needs_translation` (non-English notices) |
| `fr_marcheson_spn_sample.json` | Marchés Online (France) | Scraper exports | 5 to review: `needs_translation` |
| `ireps_nit_sample.pdf` | IREPS tender document (NIT) | Documents | Inspection finds the tender number and closing date, each with the page it came from |

## How to use them

1. Sign in as a Reviewer or Admin. A Viewer cannot upload.
2. **Data Ingestion**, then choose **Scraper exports**.
3. Drop all five `.json` files in together and click **Upload & start run**.
4. Click **Watch progress**. Expect **25 records: 10 valid, 15 to review, 0 failed**, finished in about 30 seconds.
5. Open the **Review Queue** to correct and approve the 15. For example, pick a CPV code for an IREPS tender, then click **Revalidate** and **Approve**.

**PDF:** in Data Ingestion choose **Documents**, upload `ireps_nit_sample.pdf`, and PRISM opens it with the values it found. Click **Apply to a tender…** under a value, enter the tender, and click **Apply as correction** to copy it into that tender as a recorded revision.

**More things to show:**

- **Re-upload the same files.** The records come back as `unchanged`, because PRISM skips records the engine already processed. Tick *Force re-extraction* to process them again.
- **Expected count.** Enter 30 in *Expected record count* before uploading, and the run reports the 5 missing records.

For a full-size run, upload the 9 original files from the engine's `data/gold/input_matchbox_ai/` folder. That's 630 records: 567 tenders and 63 duplicates.
