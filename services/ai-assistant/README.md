# DGMarket AI assistant (PRISM sidecar)

The FastAPI backend of **DGMarket AI**, copied from `C:\Users\hamza\OneDrive\Desktop\AI model\backend`. It turns the five scraper inputs into the validated 72-field DGMarket record. It runs the engine rules, reads attachments with OCR, and optionally does AI gap-filling, translation and CPV coding through the LiteLLM Gateway. The PRISM API starts and supervises it. Don't run it by hand for PRISM.

## Setup
```powershell
npm run assistant:setup      # in the prism folder: .venv, pinned packages, LiteLLM Gateway, gateway config and key file
npm run test:assistant       # its own pytest suite (no paid model calls)
```

- The packages are pinned to the versions of the original app's working venv (`requirements.txt`).
- `litellm[proxy]` is installed on top for the gateway.
- The OCR models the original app had already downloaded are copied over, so OCR works offline.

## AI through the LiteLLM Gateway
- **Gateway config:** `gateway/config.yaml` maps the `dgmarket-*` aliases to providers. It is created from `config.example.yaml` and is git-ignored.
  - `dgmarket-default`: Gemini 2.5 Flash
  - `dgmarket-backup`: OpenRouter
  - `dgmarket-claude`: Anthropic
  - `dgmarket-local`: Ollama
- **Keys:** `gateway/.env` (git-ignored) holds `LITELLM_MASTER_KEY` (generated) and the provider keys. Only the gateway process reads it.
- **To switch AI on:**
  1. Add at least one key, for example `GEMINI_API_KEY=...`, or start Ollama.
  2. Set `AI_PROVIDER=litellm` in `apps/api/.env`.
  3. Have an admin turn on **Settings → System → Use AI in the assistant**.
  4. Restart `npm run dev`.

## Changes made for PRISM
| File | Change |
|---|---|
| `app/acquisition/egress_guard.py` | New. A copy of PRISM's runtime egress guard |
| `app/acquisition/fetcher.py` | `DGFetcher.client` installs the guard as an httpx request hook, so attachment downloads (and every redirect) cannot reach private, loopback or cloud-metadata addresses. `DG_EGRESS_ALLOW_PRIVATE=1` turns it off, for the local test servers only |
| `app/chat/router.py` | The rules-only note in chat replies points to PRISM's switches (gateway key and Settings → System) instead of the standalone app's `backend/.env` |
| `tests/conftest.py` | Sets `DG_EGRESS_ALLOW_PRIVATE=1` for the existing tests, which serve files from 127.0.0.1 |
| `tests/unit/test_prism_egress.py` | New. Proves the guard blocks 169.254.169.254, 127.0.0.1, localhost and 10.x |
| `prism_host.py` | New launcher. Binds to 127.0.0.1, removes `/docs` and `/openapi.json`, and exits when the PRISM API process is gone |
| `prism_gateway.py` | New launcher for the LiteLLM proxy. Exits when the PRISM API process is gone |
| `prism_watchdog.py` | New. Waits on the PRISM API's process handle (`PRISM_PARENT_PID`). It does not read stdin: on Windows a blocked stdin read deadlocks native libraries such as numpy (OCR) as they load |

Nothing else in `app/` was changed. The original app's frontend, Docker files and Operations endpoints (coverage, manual queue, source health) are not used by PRISM.
