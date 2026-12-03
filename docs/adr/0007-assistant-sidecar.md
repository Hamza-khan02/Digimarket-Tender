# ADR-0007 · DGMarket AI assistant as a supervised sidecar

**Status:** accepted · **Date:** 2026-11-30

## Context
DGMarket AI is a separate chat app (FastAPI + React) that turns the five scraper inputs (`notice_text`, `notice_url`, `attachments`, `script_name`, `crawled_at`) into the validated 72-field record. It does this with the same engine, plus attachment reading with OCR and optional AI gap-filling, translation and CPV coding. PRISM needed it behind an **AI Assistant** button. The app has no user accounts, decides its AI mode only from environment variables, and talks to its AI providers through LiteLLM. The owner already runs a LiteLLM Gateway setup for it.

## Decision
- **Code:** the backend is copied into `services/ai-assistant/` and the original folder is left untouched. Two small patches: an SSRF guard on attachment downloads, and the rules-only hint text pointing to PRISM's switches. Its own pytest suite still runs.
- **Process model:** the PRISM API starts it as a child process (`AssistantSupervisor`).
  - It listens on `127.0.0.1:8100`.
  - It requires a bearer token generated at each start.
  - Its interactive docs routes are removed.
  - It exits when the API process is gone (`prism_watchdog.py` waits on the API's process handle; stdin stays closed, because a blocked stdin read deadlocks native libraries such as numpy on Windows).
  - When AI is on, the supervisor first starts the **LiteLLM Gateway** on `127.0.0.1:4400` (`prism_gateway.py`, which also exits with the API), then points the assistant at it with `litellm_proxy/dgmarket-*` model aliases.
- **One front door:** the browser only calls `/api/v1/assistant/*`, so PRISM's session, role (Admin and Reviewer), CSRF, rate-limit and audit checks apply.
  - Only the endpoints the console needs are proxied: status, chats, the SSE chat turn, uploads, five-input extract, and result and batch downloads.
  - Every chat, result and batch is recorded in `workspace.AssistantObjects`, and another user's ids answer 404.
- **The AI decision lives in one function** (`resolveAssistantMode`). AI is used only when all three hold:
  - `AI_PROVIDER=litellm`;
  - the admin setting `ai.enabled` is on;
  - the managed gateway has a usable provider (a key in `gateway/.env`, or a reachable Ollama).

  `AI_MODE` is always passed explicitly, so no `.env` file can switch AI on behind PRISM's back. Changing the setting restarts the assistant.
- **Secrets stay where they are used.** Provider keys live in `services/ai-assistant/gateway/.env` and reach the gateway process only. The assistant gets the gateway URL and master key. The console gets neither.
- **The console UI is native**, ported to JSX on PRISM's design system (7 themes, responsive, accessible). It is not an iframe. One provider holds the conversation, so the drawer and the `/assistant` page share it and closing the drawer never cuts off a stream.

## Consequences
- The data-ingestion pipeline is unchanged and stays rules-only. AI is confined to the assistant.
- The assistant keeps its own SQLite store in `STORAGE_DIR/assistant`. Its records are not tenders in the PRISM registry; users download or copy the JSON.
- Without a provider key the gateway cannot answer. Each AI call would fail only after retries (minutes per tender), so in that case the assistant runs rules-only and says so. Adding a key and restarting switches AI on.
- One assistant process per API instance. Chat locks and batch threads live in that process, like `EventHub` (ADR-0005).
