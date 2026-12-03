# ADR-0002 · Database-backed work queue (competing consumers)

**Status:** accepted · **Date:** 2026-11-25

## Context
Extraction runs take minutes, must survive API restarts, must be cancellable, and must report progress. The stack must not grow a message broker just for this.

## Decision
`pipeline.Runs` is the queue. A run is claimed atomically, in FIFO order:

```sql
WITH next AS (SELECT TOP (1) * FROM pipeline.Runs WITH (ROWLOCK, UPDLOCK, READPAST)
              WHERE Status = N'queued' ORDER BY QueuedAt, Id)
UPDATE next SET Status = N'running', StartedAt = SYSUTCDATETIME() OUTPUT inserted.*;
```

- **Skipping locked rows.** `READPAST` lets several API instances poll concurrently without blocking each other.
- **Liveness.** The run's heartbeat is updated with every result batch.
- **Restart recovery.** At startup, runs still marked `running` become `failed (interrupted)`. Their `pending` items stay retryable.
- **Exact record set.** `pipeline.RunItems` holds one row per input record, so retries ("failed + pending only") and the completeness ledger are exact.

## Consequences
- **No Redis or RabbitMQ.** The queue state is transactional, together with the results it produces.
- **Throughput limit.** The single-host limit is the CPU, not the queue.
- **Ordering.** `ORDER BY QueuedAt, Id` cannot be used with `UPDATE TOP`, hence the CTE form.
