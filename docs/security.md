# PRISM security

PRISM uses OWASP ASVS 4.0 Level 2 as its checklist. Each control below names the code that implements it and the test that checks it.

## Threat model (STRIDE)

| Threat | Example against PRISM | Controls |
|---|---|---|
| **S**poofing | Credential stuffing; a stolen session cookie | bcrypt (cost 12); lockout after 5 failures for 15 min; generic errors and timing-equalised logins; **TOTP 2FA, mandatory for admins**; httpOnly + SameSite=Strict cookies; 15-min access tokens |
| **T**ampering | Forged JWT (`alg=none`, edited claims); CSRF; mass assignment | Algorithm, issuer and audience pinned on verify; session-bound double-submit CSRF token; strict zod schemas (unknown keys rejected); locked pipeline fields (`notice_text`, `script_name`, …) |
| **R**epudiation | "I never approved that" | `tender.Revisions` stores before/after values, author and time for every change; `ops.AuditLog` records security events with IP, user agent and request ID |
| **I**nformation disclosure | SQL injection; XSS from scraped HTML; stack traces; secrets in logs | Parameterised SQL with allow-listed sort columns; React escaping everywhere; notice HTML only inside a **sandboxed srcdoc iframe** with its own CSP; RFC 9457 errors without stacks; pino redaction; TOTP secrets encrypted with AES-256-GCM |
| **D**enial of service | Upload floods; zip bombs; slow downloads | Rate limits (global, login, uploads, exports, runtime commands); per-type size limits; daily upload quota; the engine's ZIP limits (size, ratio, member count, path traversal); download size cap; run inactivity timeout |
| **E**levation of privilege | A Viewer calling admin APIs; SSRF to cloud metadata | Deny-by-default `authorize()` on every route (RBAC matrix test); restricted sessions; **egress guard** that refuses private, loopback, link-local and metadata addresses (in both Python and Node), checked again on every redirect hop |

## Control checklist

| Area | Control | Where | Verified by |
|---|---|---|---|
| Passwords | ≥12 chars, 3 of 4 character classes, no e-mail or name, common-password list, no trivial sequences | `core/security/password-policy.js` | `security.test.js` |
| Login | Lockout (`LOGIN_MAX_ATTEMPTS`, `LOCKOUT_MINUTES`); rate limit per IP + e-mail; identical error for unknown users | `modules/auth/auth.service.js` | integration test (lockout) |
| 2FA | RFC 6238 TOTP (±1 step); 10 hashed recovery codes; secret encrypted with AES-256-GCM; mandatory for admins (restricted session until enrolled) | `core/security/mfa-service.js`, `session-guard.js` | `security.test.js`, `http-security.test.js` |
| Sessions | Access token 15 min; refresh rotation with **reuse detection**; idle timeout; `TokenVersion` revocation; logout revokes the token ID; session list with revoke | `token-service.js`, `auth.service.js` | integration test (refresh reuse), `http-security.test.js` |
| CSRF | `X-CSRF-Token` must equal the cookie and verify as `HMAC(sid, nonce)` | `session-guard.js#csrfProtect` | `http-security.test.js` |
| Access control | `authorize(...roles)` on each route; 403s audited as `access.denied` | `route-builder.js`, `app.js` | RBAC matrix (27 cases) |
| Input | zod strict schemas for body, params and query; 1 MB JSON limit | `core/http/toolkit.js` | unknown-field and SQL-injection tests |
| SQL | Parameters only; `orderAndPage` allow-list; `likePattern` escaping | `core/db/database.js`, `toolkit.js` | sort-injection test |
| Uploads | Magic-byte typing (`%PDF`, `PK`, `D0CF11E0`, JSON); sanitised names; storage outside the web root and OneDrive; never executed; downloads sent as `attachment` + `nosniff`; PDFs served with `CSP: sandbox` | `modules/ingestion/ingestion.service.js` | runtime `inspect` rejects disguised executables |
| SSRF | Every host resolved and checked against blocked address ranges, on each redirect hop | `prism_extractor/egress_guard.py`, `core/security/egress-guard.js` | 20+ cases in Python and Node |
| Headers | Strict CSP (no inline script, `frame-ancestors 'none'`, `object-src 'none'`); HSTS in production; COOP/CORP; Referrer-Policy; Permissions-Policy; `X-Powered-By` removed | `http-hardening.js` | header test |
| CORS | Allow-list (`CORS_ORIGIN`) with credentials | `http-hardening.js` | CORS test |
| Exports | Formula-injection escaping (`= + - @ \t \r`); exports audited | `domain/export-formatter.js` | `domain.test.js` |
| Secrets | `.env` only; zod refuses short secrets and placeholders | `core/config/env.js` | startup check |
| Database | `prism_app` has DML only; `prism_migrator` handles DDL; encrypted connection | `database/bootstrap.sql` | - |
| Process | Runtime spawned without a shell, with a minimal environment and server-generated paths | `orchestration/worker-bridge.js` | worker-bridge tests |
| Logging | pino redacts passwords, tokens, cookies and codes; request IDs correlate logs and errors | `core/logging/logger.js` | - |
| Supply chain | Lockfiles; `npm audit`; `pip-audit` for the runtime | root `npm run audit` | - |

## AI and data protection
- **The data-ingestion pipeline is always rules-only.** The runtime uses the engine's `NullLLM`.
- **AI is confined to the DGMarket AI assistant** (ADR-0007). It is used only when all three hold:
  - `AI_PROVIDER=litellm` in `apps/api/.env`;
  - an admin switched on `ai.enabled`, which is audited and restarts the assistant;
  - the LiteLLM Gateway has a usable provider (a key, or a reachable Ollama).

  Otherwise the assistant runs rules-only. `AI_MODE` is passed explicitly, so no `.env` file can turn AI on.
- **Where secrets live:**
  - Provider keys are only in `services/ai-assistant/gateway/.env` (git-ignored) and only in the gateway process's environment.
  - The assistant gets the gateway URL and master key, never the provider keys.
  - Neither ever reaches the browser; the status API returns provider *names* only.
- **Isolation of the assistant and gateway:**
  - Both bind to 127.0.0.1.
  - The assistant needs a bearer token generated at every start, its unauthenticated `/docs` routes are removed, and it gets an allow-listed environment (no database or JWT secrets).
  - Every request goes through PRISM's authentication, Admin/Reviewer role check, CSRF check and a 30/min rate limit.
  - Chats, results and batches are owner-scoped (`workspace.AssistantObjects`); other users get 404.
  - Audit entries record sizes and counts, never notice text.
- **Attachment downloads** in the assistant go through the same egress guard as the runtime (SSRF: private, loopback and metadata addresses are blocked on every redirect hop).
- **Model output:** replies render as Markdown with raw HTML disabled. AI values without evidence in the notice text send the record to review.

## Operational recommendations
- Run behind TLS with `NODE_ENV=production`, so cookies get `Secure` and HSTS is sent. Set `TRUST_PROXY=true` only behind a trusted reverse proxy.
- Back up `Prism` daily: full backup plus log backups, scheduled with SSMS maintenance plans or `sqlcmd`. Store backups off-host.
- Rotate the JWT and CSRF secrets by redeploying with new values, which forces everyone to sign in again. Rotate `DATA_ENCRYPTION_KEY` only together with a 2FA reset for every user.
