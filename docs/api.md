# PRISM API (v1)

The authoritative contract is the generated **OpenAPI 3.1** document:

- `GET /api/v1/openapi.json` (signed-in users)
- Swagger UI at `/api/docs` (development only)
- `npm run openapi -w @prism/api` writes it to `docs/openapi.json`

The OpenAPI document is generated from the same zod schemas that validate requests, so it cannot drift from the implementation.

## Conventions
- **Base path:** `/api/v1`.
- **Authentication:** `prism_at` cookie. Unsafe methods also need the `X-CSRF-Token` header.
- **Pagination:** `?page=1&pageSize=25&sort=<allow-listed>&order=asc|desc`. List responses are `{ data, meta: { page, pageSize, total, totalPages } }`.
- **Errors** follow RFC 9457 (`application/problem+json`):
  `{ type, title, status, detail, code, instance, requestId, errors? }`. `code` is stable, e.g. `TENDER_NOT_FOUND`, `CSRF_FAILED`, `PRECONDITION_FAILED`, `SCHEMA_ERRORS_PRESENT`.
- **Optimistic concurrency:** `GET /tenders/:id` returns an `ETag`. `PUT /tenders/:id`, approve, reject and accept-result require `If-Match`. A missing header gets 428; a stale value gets 412.
- **Correlation:** every response carries `X-Request-Id`.

## Endpoint overview

| Area | Endpoints |
|---|---|
| Auth | `POST auth/login`, `POST auth/login/mfa`, `POST auth/refresh`, `POST auth/logout`, `GET auth/me`, `GET auth/csrf`, `PUT auth/password`, `POST auth/mfa/{setup,verify,disable,recovery-codes}`, `GET/DELETE auth/sessions` |
| Dashboard | `GET dashboard/{stats,charts,recent-tenders,recent-runs,recent-documents}` |
| Tenders | `GET/POST tenders`, `GET/PUT/DELETE tenders/:id`, `GET tenders/:id/{notice-text,history,results/:resultId}`, `POST tenders/:id/{revalidate,reprocess,accept-result,link-parent,assign}`, `POST tenders/bulk`, `GET tenders/export?format=csv|xlsx|json` |
| Attachments | `POST tenders/:id/attachments/:attId/{upload,retry}`, `GET tenders/:id/attachments/:attId/{file,ocr}` |
| Documents | `POST documents/upload` (multipart), `GET documents`, `GET documents/:id[/records\|/download]`, `POST documents/:id/{inspect,create-tender,apply-candidate}`, `DELETE documents/:id` |
| Extraction | `POST extraction/start`, `GET extraction/runs[/:id[/items\|/logs]]`, `POST extraction/runs/:id/{retry,cancel}` |
| Validation | `GET validation/review`, `POST validation/:id/{approve,reject,revalidate}`, `POST validation/:id/issues/:issueId/resolve` |
| Reports | `GET reports/summary`, `GET reports/export?type=summary|sources|monthly|reasons|failures&format=csv|xlsx` |
| Sources | `GET/PUT sources[/:id]`, `POST sources/:id/health-check`, `GET sources/:id/health-history`, `POST sources/sync` |
| Collaboration | `GET/POST tenders/:id/comments`, `PUT/DELETE comments/:id`, `GET/POST tenders/:id/annotations`, `PUT/DELETE annotations/:id` |
| Workspace | `GET/PUT me/preferences`, `GET/POST/PUT/DELETE views`, `GET/POST/DELETE watchlist`, `GET calendar`, `GET search` |
| Realtime | `GET events` (SSE), `GET/POST presence` |
| Admin | `GET/POST/PUT users`, `POST users/:id/{reset-password,unlock,reset-mfa}`, `GET users/directory`, `GET/PUT settings`, `GET audit-log`, `GET system/health` |
| Probes | `GET /healthz`, `GET /readyz` |

## Example: correct a field, then approve

```http
GET /api/v1/tenders/1042                        → 200, ETag: "AAAAAAAAB9E="
PUT /api/v1/tenders/1042
If-Match: "AAAAAAAAB9E="
X-CSRF-Token: …
{ "fields": { "cpvs": [{ "cpv_code": "34947000" }] }, "comment": "From the NIT schedule" }
                                                → 200 { changed: ["cpvs"], status: "valid", schemaErrors: [], autoResolved: 1 }, new ETag
POST /api/v1/validation/1042/approve   (If-Match: <new ETag>)   → 204
```
