# ADR-0001 · Polyglot control plane (Node.js) and data plane (Python)

**Status:** accepted · **Date:** 2026-11-25

## Context
The web platform must be Node.js/Express with SQL Server. The extraction logic already exists in Python and is validated at 566/567 schema-valid sample records, with accuracy floors enforced by tests. That logic depends on:

- pdfplumber table geometry
- xlrd/openpyxl
- pyspellchecker line-joining
- lxml HTML cleaning
- Draft 2020-12 JSON-Schema validation

## Decision
- **Node.js owns the control plane:** HTTP API, authentication, RBAC, workflows, database, queue and real-time.
- **Python owns the data plane:** a thin runtime (`prism_extractor`) imports the engine and calls `pipeline.process_record()` directly.
- **One-way communication:** the API spawns the runtime with an argument array and no shell. The runtime replies in JSON Lines over stdout ([wire protocol](../wire-protocol.md)).

## Consequences
- Extraction accuracy is preserved by construction. The equivalence test checks that every one of the 630 sample records gets the same routing and output as the engine.
- Each language does what it is best at, and the boundary is a small, versioned protocol (`"v": 1` on every message).
- **Cost:** spawn latency of about 1 s for one-shot commands (`validate`, `compose`, `inspect`). This is acceptable for human-paced actions; a long-lived worker pool can replace it later without changing the protocol.
- **Rejected:** rewriting the engine in JavaScript. It would lose accuracy and duplicate maintenance.
