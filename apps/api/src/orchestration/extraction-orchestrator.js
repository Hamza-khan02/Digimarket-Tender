/**
 * ExtractionOrchestrator - a database-backed work queue (competing consumers).
 *
 * Runs are claimed with `UPDLOCK, READPAST` in FIFO order, so several API instances can
 * share one queue without a broker. Each claimed run gets a fresh runtime process; its
 * events stream into the ResultIngestor; the RunReconciler checks the ledger at the end.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, sql, withTransaction } from '../core/db/database.js';
import { env } from '../core/config/env.js';
import { logger } from '../core/logging/logger.js';
import { ROLES } from '../core/security/roles.js';
import { resolveStored, runDir } from '../core/storage.js';
import { notifyRoles, notifyUser } from '../modules/notifications/notifications.service.js';
import { hub } from '../modules/realtime/event-hub.js';
import { getSetting } from '../modules/system/settings.service.js';
import { reconcileRun } from './run-reconciler.js';
import { ResultIngestor } from './result-ingestor.js';

const POLL_MS = 3_000;

export class ExtractionOrchestrator {
  constructor({ bridge, maxConcurrent = env.MAX_CONCURRENT_RUNS }) {
    this.bridge = bridge;
    this.maxConcurrent = maxConcurrent;
    this.active = new Map(); // runId -> handle
    this.ticking = false;
    this.timer = null;
    this.stopped = false;
  }

  async start() {
    await this.recover();
    this.timer = setInterval(() => void this.tick(), POLL_MS);
    this.timer.unref?.();
    void this.tick();
    logger.info({ maxConcurrent: this.maxConcurrent }, 'extraction orchestrator started');
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    for (const handle of this.active.values()) handle.cancel?.(2_000);
  }

  wake() {
    setImmediate(() => void this.tick());
  }

  status() {
    return { activeRuns: [...this.active.keys()], maxConcurrent: this.maxConcurrent };
  }

  /** Runs interrupted by an API restart are failed; their pending records stay retryable. */
  async recover() {
    const interrupted = await db.many(
      `UPDATE pipeline.Runs SET Status = N'failed', CompletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME(),
          ErrorMessage = N'Interrupted: the API stopped while this run was in progress. Retry it to process the remaining records.'
       OUTPUT inserted.Id
       WHERE Status = N'running'`,
    );
    if (interrupted.length) {
      await db.query(`UPDATE ingest.Documents SET Status = N'parsed', UpdatedAt = SYSUTCDATETIME()
                       WHERE Status IN (N'queued', N'processing')
                         AND Id NOT IN (SELECT rd.DocumentId FROM pipeline.RunDocuments rd
                                        JOIN pipeline.Runs r ON r.Id = rd.RunId WHERE r.Status = N'queued')`);
      logger.warn({ runs: interrupted.map((r) => r.Id) }, 'recovered interrupted runs');
    }
  }

  async tick() {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      while (this.active.size < this.maxConcurrent) {
        const run = await this.claimNext();
        if (!run) break;
        this.active.set(run.Id, { cancel: () => {} });
        void this.execute(run).finally(() => {
          this.active.delete(run.Id);
          this.wake();
        });
      }
    } catch (err) {
      logger.error({ err }, 'orchestrator tick failed');
    } finally {
      this.ticking = false;
    }
  }

  claimNext() {
    return db.one(
      `WITH next AS (
         SELECT TOP (1) * FROM pipeline.Runs WITH (ROWLOCK, UPDLOCK, READPAST)
          WHERE Status = N'queued' ORDER BY QueuedAt, Id)
       UPDATE next SET Status = N'running', StartedAt = SYSUTCDATETIME(), HeartbeatAt = SYSUTCDATETIME(),
              UpdatedAt = SYSUTCDATETIME()
       OUTPUT inserted.*;`,
    );
  }

  cancel(runId) {
    const handle = this.active.get(runId);
    if (!handle) return false;
    handle.cancel();
    return true;
  }

  async buildSpec(run) {
    const options = JSON.parse(run.OptionsJson || '{}');
    const documents = await db.many(
      `SELECT d.Id, d.StoragePath, d.OriginalName FROM pipeline.RunDocuments rd
         JOIN ingest.Documents d ON d.Id = rd.DocumentId WHERE rd.RunId = @runId ORDER BY rd.SortOrder`,
      { runId: run.Id },
    );
    const items = await db.many(
      `SELECT ri.RawRecordId, rr.DocumentId, rr.RecordIndex FROM pipeline.RunItems ri
         JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId WHERE ri.RunId = @runId`,
      { runId: run.Id },
    );
    const rawIndex = new Map(items.map((i) => [`${i.DocumentId}:${i.RecordIndex}`, i.RawRecordId]));
    const subset = run.RunType !== 'extract';
    const files = documents.map((d) => ({
      path: resolveStored(d.StoragePath),
      original_name: path.basename(d.StoragePath),
      document_id: d.Id,
      indexes: subset ? items.filter((i) => i.DocumentId === d.Id).map((i) => i.RecordIndex) : null,
    })).filter((f) => !f.indexes || f.indexes.length);

    const known = {};
    if (!options.force) {
      const rows = await db.many(
        `SELECT t.DedupKey, t.ContentHash, t.AttachmentStatus, t.EngineFingerprint, t.Id
           FROM tender.Tenders t
          WHERE t.DedupKey IS NOT NULL AND t.ScriptName IN (
                SELECT DISTINCT rr.ScriptName FROM pipeline.RunItems ri
                  JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId WHERE ri.RunId = @runId)`,
        { runId: run.Id },
      );
      for (const r of rows) {
        known[r.DedupKey] = { content_hash: r.ContentHash, attachment_status: r.AttachmentStatus,
          engine_fingerprint: r.EngineFingerprint, tender_id: Number(r.Id) };
      }
    }
    const overrides = Object.fromEntries((await db.many(
      `SELECT a.Url, d.StoragePath FROM tender.Attachments a JOIN ingest.Documents d ON d.Id = a.ManualDocumentId
        WHERE a.ManualDocumentId IS NOT NULL AND a.TenderId IN (
              SELECT rr.TenderId FROM pipeline.RunItems ri JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId
               WHERE ri.RunId = @runId AND rr.TenderId IS NOT NULL)`,
      { runId: run.Id },
    )).map((r) => [r.Url, resolveStored(r.StoragePath)]));

    const dir = runDir(run.Id);
    await fs.mkdir(dir, { recursive: true });
    const knownPath = path.join(dir, 'known.json');
    await fs.writeFile(knownPath, JSON.stringify(known));
    const spec = {
      run_id: run.Id,
      files,
      storage_dir: env.storage.root,
      known: knownPath,
      options: {
        use_attachments: options.useAttachments ?? (await getSetting('pipeline.useAttachments', true)),
        offline: Boolean(options.offline),
        workers: await getSetting('pipeline.workerThreads', env.WORKER_THREADS),
        force: Boolean(options.force),
        allow_private_egress: env.EGRESS_ALLOW_PRIVATE,
        ocr_enabled: env.OCR_ENABLED,
      },
      overrides,
      refresh_urls: options.refreshUrls ?? [],
    };
    const specPath = path.join(dir, 'run.json');
    await fs.writeFile(specPath, JSON.stringify(spec, null, 1));
    return { specPath, rawIndex, logPath: path.join(env.storage.logs, `run-${run.Id}.log`) };
  }

  async execute(run) {
    const log = logger.child({ runId: run.Id });
    let ingestor;
    try {
      await db.query(`UPDATE ingest.Documents SET Status = N'processing', UpdatedAt = SYSUTCDATETIME()
                       WHERE Id IN (SELECT DocumentId FROM pipeline.RunDocuments WHERE RunId = @runId)`, { runId: run.Id });
      const { specPath, rawIndex, logPath } = await this.buildSpec(run);
      const sources = new Map((await db.many('SELECT Id, Family FROM registry.Sources')).map((s) => [s.Family, s.Id]));
      await db.query('UPDATE pipeline.Runs SET LogPath = @logPath WHERE Id = @id', { logPath, id: run.Id });
      ingestor = new ResultIngestor({
        runId: run.Id, rawIndex, sources,
        onFlushed: (counters) => hub.broadcast('run.progress', { runId: run.Id, status: 'running', ...counters }),
      });
      const handle = this.bridge.startExtraction(specPath, {
        logPath,
        onEvent: async (message) => {
          if (message.type === 'record') return ingestor.push(message);
          if (message.type === 'started') {
            await db.query(
              `UPDATE pipeline.Runs SET EngineFingerprint = @fp, EngineVersion = @version, ProcessId = @pid,
                  HeartbeatAt = SYSUTCDATETIME() WHERE Id = @id`,
              { fp: message.engine_fingerprint, version: message.engine_version, pid: handle.pid ?? null, id: run.Id },
            );
          }
          return undefined;
        },
      });
      this.active.set(run.Id, handle);
      const cancelWatch = setInterval(async () => {
        const row = await db.one('SELECT CancelRequested FROM pipeline.Runs WHERE Id = @id', { id: run.Id }).catch(() => null);
        if (row?.CancelRequested) handle.cancel();
      }, 2_000);
      cancelWatch.unref?.();
      const outcome = await handle.done;
      clearInterval(cancelWatch);
      await ingestor.close();
      await this.finish(run, outcome, ingestor, log);
    } catch (err) {
      log.error({ err }, 'run failed');
      await ingestor?.close().catch(() => {});
      await this.finish(run, { fatal: { error: err.message }, code: -1 }, ingestor, log);
    }
  }

  async finish(run, outcome, ingestor, log) {
    const reconciliation = await reconcileRun(run.Id);
    let status;
    let error = null;
    if (outcome.cancelRequested) status = 'cancelled';
    else if (outcome.fatal || (outcome.code !== 0 && !outcome.finished)) {
      status = 'failed';
      error = (outcome.fatal?.error ?? `runtime exited with code ${outcome.code}`)
        + (outcome.stderrTail ? `\n--- runtime log (tail) ---\n${outcome.stderrTail.slice(-1500)}` : '');
    } else if (reconciliation.counts.failed > 0 || !reconciliation.invariantOk || reconciliation.counts.pending > 0) {
      status = 'completed_with_errors';
    } else status = 'completed';

    await withTransaction(async (tx) => {
      await tx.query(
        `UPDATE pipeline.Runs SET Status = @status, CompletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME(),
            ErrorMessage = @error, ReconciliationJson = @reconciliation,
            ValidRecords = @valid, ReviewRecords = @review, FailedRecords = @failed, DuplicateRecords = @duplicate,
            UnchangedRecords = @unchanged, PendingRecords = @pending
          WHERE Id = @id`,
        {
          status, error: error?.slice(0, 4000) ?? null, id: run.Id,
          reconciliation: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(reconciliation) },
          ...reconciliation.counts,
        },
      );
      await tx.query(
        `UPDATE d SET Status = CASE
              WHEN @status = N'failed' THEN N'failed'
              WHEN EXISTS (SELECT 1 FROM ingest.RawRecords r WHERE r.DocumentId = d.Id AND r.ProcessingStatus = N'pending') THEN N'parsed'
              ELSE N'processed' END,
            UpdatedAt = SYSUTCDATETIME()
          FROM ingest.Documents d WHERE d.Id IN (SELECT DocumentId FROM pipeline.RunDocuments WHERE RunId = @id)`,
        { status, id: run.Id },
      );
    });
    await this.pruneResults(run.Id).catch((err) => log.warn({ err }, 'result retention failed'));

    const c = reconciliation.counts;
    const severity = status === 'completed' ? 'success' : status === 'failed' ? 'error' : 'warning';
    const title = `Run #${run.Id} ${status.replace(/_/g, ' ')}`;
    const message = `${c.valid} valid, ${c.review} review, ${c.failed} failed, ${c.duplicate} duplicate, ${c.unchanged} unchanged`
      + (c.pending ? `, ${c.pending} pending` : '');
    hub.broadcast('run.finished', { runId: run.Id, status, ...c });
    if (run.CreatedBy) await notifyUser(run.CreatedBy, { type: 'run.finished', severity, title, message, link: `/pipeline/runs/${run.Id}` });
    if (c.review > 0) {
      await notifyRoles([ROLES.ADMIN, ROLES.REVIEWER], {
        type: 'review.new', severity: 'info', title: `${c.review} tender(s) need review`, message: `From run #${run.Id}`, link: '/review',
      }, { exceptUserId: run.CreatedBy });
    }
    if (status === 'failed') {
      await notifyRoles([ROLES.ADMIN], { type: 'run.failed', severity: 'error', title, message: error?.slice(0, 300), link: `/pipeline/runs/${run.Id}` },
        { exceptUserId: run.CreatedBy });
    }
    if (ingestor?.linkedParents.size) await this.queueCorrigendumRefresh([...ingestor.linkedParents], run.CreatedBy);
    log.info({ status, ...c }, 'run finished');
  }

  /** Keeps the newest N results per tender (and every result still referenced). */
  async pruneResults(runId) {
    const keep = await getSetting('retention.resultsPerTender', env.RESULT_RETENTION_PER_TENDER);
    await db.query(
      `SELECT r.Id INTO #old FROM (
          SELECT Id, ROW_NUMBER() OVER (PARTITION BY TenderId ORDER BY CreatedAt DESC, Id DESC) AS rn
            FROM pipeline.ExtractionResults
           WHERE TenderId IN (SELECT DISTINCT TenderId FROM pipeline.ExtractionResults WHERE RunId = @runId AND TenderId IS NOT NULL)
        ) r WHERE r.rn > @keep
          AND r.Id NOT IN (SELECT LatestResultId FROM tender.Tenders WHERE LatestResultId IS NOT NULL);
       UPDATE tender.ValidationIssues SET ResultId = NULL WHERE ResultId IN (SELECT Id FROM #old);
       DELETE FROM pipeline.ExtractionResults WHERE Id IN (SELECT Id FROM #old);
       DROP TABLE #old;`,
      { runId, keep },
    );
  }

  /** Re-checks the attachments of tenders that just received a corrigendum. */
  async queueCorrigendumRefresh(parentIds, userId) {
    for (const tenderId of parentIds) {
      const tender = await db.one(
        `SELECT t.RawRecordId, (SELECT STRING_AGG(CAST(Url AS NVARCHAR(MAX)), NCHAR(10)) FROM tender.Attachments
                                 WHERE TenderId = t.Id AND Processable = 1) AS Urls
           FROM tender.Tenders t WHERE t.Id = @id AND t.RawRecordId IS NOT NULL`,
        { id: { type: sql.BigInt, value: tenderId } },
      );
      if (!tender) continue;
      await createRun({ runType: 'reprocess', rawRecordIds: [tender.RawRecordId],
        options: { force: true, refreshUrls: tender.Urls ? tender.Urls.split('\n') : [], reason: 'corrigendum' }, userId });
    }
    this.wake();
  }
}

/**
 * Creates a queued run with its documents and items in one transaction.
 * `documentIds` -> every raw record of those documents; `rawRecordIds` -> exactly those.
 */
export async function createRun({ runType = 'extract', documentIds = [], rawRecordIds = [], options = {}, parentRunId = null,
  expectedRecords = null, userId = null }) {
  return withTransaction(async (tx) => {
    const run = await tx.one(
      `INSERT INTO pipeline.Runs (RunType, ParentRunId, OptionsJson, ExpectedRecords, CreatedBy)
       OUTPUT inserted.Id VALUES (@runType, @parentRunId, @options, @expected, @userId)`,
      { runType, parentRunId, options: JSON.stringify(options), expected: expectedRecords, userId },
    );
    const runId = run.Id;
    if (documentIds.length) {
      for (const [i, documentId] of documentIds.entries()) {
        await tx.query('INSERT INTO pipeline.RunDocuments (RunId, DocumentId, SortOrder) VALUES (@runId, @documentId, @i)',
          { runId, documentId, i });
      }
      await tx.query(
        `INSERT INTO pipeline.RunItems (RunId, RawRecordId)
         SELECT @runId, Id FROM ingest.RawRecords WHERE DocumentId IN (SELECT DocumentId FROM pipeline.RunDocuments WHERE RunId = @runId)`,
        { runId },
      );
    } else {
      const ids = [...new Set(rawRecordIds.map(Number))];
      for (let i = 0; i < ids.length; i += 500) {
        const slice = ids.slice(i, i + 500);
        await tx.query(
          `INSERT INTO pipeline.RunItems (RunId, RawRecordId) SELECT @runId, Id FROM ingest.RawRecords
            WHERE Id IN (${slice.map((_, k) => `@id${k}`).join(', ')})`,
          { runId, ...Object.fromEntries(slice.map((id, k) => [`id${k}`, { type: sql.BigInt, value: id }])) },
        );
      }
      await tx.query(
        `INSERT INTO pipeline.RunDocuments (RunId, DocumentId, SortOrder)
         SELECT @runId, d.DocumentId, ROW_NUMBER() OVER (ORDER BY d.DocumentId)
           FROM (SELECT DISTINCT rr.DocumentId FROM pipeline.RunItems ri JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId
                  WHERE ri.RunId = @runId) d`,
        { runId },
      );
    }
    const total = await tx.one(
      `UPDATE pipeline.Runs SET TotalRecords = (SELECT COUNT(*) FROM pipeline.RunItems WHERE RunId = @runId),
          PendingRecords = (SELECT COUNT(*) FROM pipeline.RunItems WHERE RunId = @runId)
       OUTPUT inserted.TotalRecords WHERE Id = @runId`,
      { runId },
    );
    if (!total.TotalRecords) throw Object.assign(new Error('The run has no records to process.'), { code: 'EMPTY_RUN' });
    await tx.query(`UPDATE ingest.Documents SET Status = N'queued', UpdatedAt = SYSUTCDATETIME()
                     WHERE Id IN (SELECT DocumentId FROM pipeline.RunDocuments WHERE RunId = @runId)`, { runId });
    return { id: runId, totalRecords: total.TotalRecords };
  });
}
