# ADR-0005 · Server-Sent Events for real-time

**Status:** accepted · **Date:** 2026-11-25

## Decision
- **Transport.** One `GET /api/v1/events` stream per browser tab, carrying `notification`, `run.progress`, `run.finished`, `run.queued`, `presence`, `tender.comment` and `tender.annotation` events.
- **Presence.** Tabs send a heartbeat (`POST /presence`) every 20 s, but only while visible and while the user is active. Entries expire after 60 s.
- **Cross-tab view.** "My open pages" lists the user's other tabs through `BroadcastChannel`, with no server round-trip.
- **Fallback.** The client reconnects with exponential backoff, refreshing the session first. Pages fall back to polling while the stream is down.

## Why SSE over WebSockets?
- Traffic is server → client only; client → server stays plain REST, with CSRF.
- SSE works through the Vite proxy and ordinary HTTP infrastructure, and reconnects automatically.

## Scaling note
`EventHub` and `PresenceRegistry` are in-process, which is correct for one API instance. With several instances:
- Publish events on a shared broker (for example Redis pub/sub) and have each instance fan out to its own connections.
- Store presence with a TTL in the same broker.
