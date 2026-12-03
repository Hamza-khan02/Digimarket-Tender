import fs from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam, orderAndPage, paged, pageQuery, SqlFilter } from '../../core/http/toolkit.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { createRun } from '../../orchestration/extraction-orchestrator.js';
import { audit } from '../audit/audit.service.js';
import { hub } from '../realtime/event-hub.js';

const SORT = { id: 'r.Id', created: 'r.CreatedAt', status: 'r.Status', total: 'r.TotalRecords' };
const STATUSES = ['queued', 'running', 'completed', 'completed_with_errors', 'failed', 'cancelled'];

export const toRun = (r) => ({
  id: r.Id, type: r.RunType, parentRunId: r.ParentRunId, status: r.Status,
  counts: { total: r.TotalRecords, valid: r.ValidRecords, review: r.ReviewRecords, failed: r.FailedRecords,
    duplicate: r.DuplicateRecords, unchanged: r.UnchangedRecords, pending: r.PendingRecords },
  processed: r.TotalRecords - r.PendingRecords,
  expectedRecords: r.ExpectedRecords, cancelRequested: Boolean(r.CancelRequested),
  queuedAt: r.QueuedAt, startedAt: r.StartedAt, completedAt: r.CompletedAt, heartbeatAt: r.HeartbeatAt,
  durationSeconds: r.StartedAt ? Math.round(((r.CompletedAt ? new Date(r.CompletedAt) : new Date()) - new Date(r.StartedAt)) / 1000) : null,
  error: r.ErrorMessage, engine: r.EngineVersion ? { version: r.EngineVersion, fingerprint: r.EngineFingerprint } : null,
  documents: r.DocumentNames ? r.DocumentNames.split('\n') : undefined,
  createdBy: r.CreatorName ? { id: r.CreatedBy, name: r.CreatorName } : null, createdAt: r.CreatedAt,
  options: r.OptionsJson ? JSON.parse(r.OptionsJson) : undefined,
});

const RUN_SELECT = `
  SELECT r.*, u.FullName AS CreatorName,
    (SELECT STRING_AGG(CAST(d.OriginalName AS NVARCHAR(MAX)), NCHAR(10)) WITHIN GROUP (ORDER BY rd.SortOrder)
       FROM pipeline.RunDocuments rd JOIN ingest.Documents d ON d.Id = rd.DocumentId WHERE rd.RunId = r.Id) AS DocumentNames
  FROM pipeline.Runs r LEFT JOIN iam.Users u ON u.Id = r.CreatedBy`;

export function createPipelineRouter({ orchestrator }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/extraction', 'Pipeline Runs');

  r.post('/start', {
    summary: 'Start one extraction run over the selected scraper exports (duplicates are resolved across all of them)',
    roles: CAN.operate, status: 202,
    body: z.object({
      documentIds: z.array(z.number().int().positive()).min(1).max(50),
      options: z.object({ useAttachments: z.boolean().optional(), force: z.boolean().optional(), offline: z.boolean().optional() }).strict().default({}),
      expectedRecords: z.number().int().min(1).optional(),
    }).strict(),
  }, async (req, res) => {
    const { documentIds, options, expectedRecords } = req.valid.body;
    const docs = await db.many(
      `SELECT Id, Status, Purpose, DocumentType FROM ingest.Documents WHERE DeletedAt IS NULL AND Id IN (${documentIds.map((_, i) => `@d${i}`).join(', ')})`,
      Object.fromEntries(documentIds.map((id, i) => [`d${i}`, id])),
    );
    if (docs.length !== new Set(documentIds).size) throw problems.notFound('Document');
    const wrong = docs.find((d) => d.DocumentType !== 'scraper_json');
    if (wrong) throw problems.unprocessable(`Document #${wrong.Id} is not a scraper export.`, 'NOT_EXTRACTABLE');
    const busy = docs.find((d) => ['queued', 'processing'].includes(d.Status));
    if (busy) throw problems.conflict(`Document #${busy.Id} is already queued or being processed.`, 'DOCUMENT_BUSY');
    let run;
    try {
      run = await createRun({ runType: 'extract', documentIds, options, expectedRecords: expectedRecords ?? null, userId: req.user.id });
    } catch (err) {
      if (err.code === 'EMPTY_RUN') throw problems.unprocessable(err.message, 'EMPTY_RUN');
      throw err;
    }
    orchestrator.wake();
    hub.broadcast('run.queued', { runId: run.id });
    await audit(req, 'run.started', { entityType: 'run', entityId: run.id, details: { documentIds, options } });
    res.status(202).json(run);
  });

  r.get('/runs', {
    summary: 'Pipeline runs',
    query: z.object({ ...pageQuery(SORT), status: z.enum(STATUSES).optional(), documentId: z.coerce.number().int().optional() }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = new SqlFilter()
      .when(q.status, 'r.Status = @status', { status: q.status })
      .when(q.documentId, 'EXISTS (SELECT 1 FROM pipeline.RunDocuments x WHERE x.RunId = r.Id AND x.DocumentId = @documentId)', { documentId: q.documentId });
    const page = orderAndPage(q, SORT, 'r.Id');
    const [rows, total] = await Promise.all([
      db.many(`${RUN_SELECT} ${filter.where} ${page.clause}`, { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n FROM pipeline.Runs r ${filter.where}`, filter.params),
    ]);
    res.json(paged(rows.map(toRun), total.n, q));
  });

  r.get('/runs/:id', { summary: 'Run detail with reconciliation ledger', params: idParam }, async (req, res) => {
    const run = await db.one(`${RUN_SELECT} WHERE r.Id = @id`, { id: req.valid.params.id });
    if (!run) throw problems.notFound('Run');
    const documents = await db.many(
      `SELECT d.Id, d.OriginalName, d.RecordCount, d.ExpectedRecordCount, d.Status FROM pipeline.RunDocuments rd
         JOIN ingest.Documents d ON d.Id = rd.DocumentId WHERE rd.RunId = @id ORDER BY rd.SortOrder`, { id: run.Id });
    const children = await db.many('SELECT Id, RunType, Status, CreatedAt FROM pipeline.Runs WHERE ParentRunId = @id ORDER BY Id', { id: run.Id });
    res.json({
      ...toRun(run),
      reconciliation: run.ReconciliationJson ? JSON.parse(run.ReconciliationJson) : null,
      documentList: documents.map((d) => ({ id: d.Id, name: d.OriginalName, records: d.RecordCount, expected: d.ExpectedRecordCount, status: d.Status })),
      retries: children.map((c) => ({ id: c.Id, type: c.RunType, status: c.Status, createdAt: c.CreatedAt })),
      active: orchestrator.status().activeRuns.includes(run.Id),
    });
  });

  r.get('/runs/:id/items', {
    summary: 'Records of a run with their outcome', params: idParam,
    query: z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50),
      outcome: z.enum(['pending', 'valid', 'review', 'failed', 'duplicate', 'unchanged']).optional() }).strict(),
  }, async (req, res) => {
    const { page, pageSize, outcome } = req.valid.query;
    const params = { id: req.valid.params.id, outcome: outcome ?? null, offset: (page - 1) * pageSize, limit: pageSize };
    const where = 'WHERE ri.RunId = @id AND (@outcome IS NULL OR ri.Outcome = @outcome)';
    const [rows, total] = await Promise.all([
      db.many(
        `SELECT ri.RawRecordId, ri.Outcome, ri.ErrorMessage, ri.DurationMs, rr.RecordIndex, rr.ScriptName, rr.NoticeUrl, rr.TenderId,
                d.OriginalName, d.Id AS DocumentId, LEFT(COALESCE(t.NoticeTitle, t.LocalTitle), 200) AS Title
           FROM pipeline.RunItems ri JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId
           JOIN ingest.Documents d ON d.Id = rr.DocumentId LEFT JOIN tender.Tenders t ON t.Id = rr.TenderId
           ${where} ORDER BY d.OriginalName, rr.RecordIndex OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, params),
      db.one(`SELECT COUNT(*) AS n FROM pipeline.RunItems ri ${where}`, params),
    ]);
    res.json(paged(rows.map((x) => ({
      rawRecordId: Number(x.RawRecordId), outcome: x.Outcome, error: x.ErrorMessage, durationMs: x.DurationMs, index: x.RecordIndex,
      scriptName: x.ScriptName, noticeUrl: x.NoticeUrl, tenderId: x.TenderId ? Number(x.TenderId) : null, title: x.Title,
      document: { id: x.DocumentId, name: x.OriginalName },
    })), total.n, { page, pageSize }));
  });

  r.get('/runs/:id/logs', { summary: 'Tail of the runtime log', params: idParam,
    query: z.object({ bytes: z.coerce.number().int().min(1024).max(1_000_000).default(200_000) }).strict() }, async (req, res) => {
    const run = await db.one('SELECT LogPath FROM pipeline.Runs WHERE Id = @id', { id: req.valid.params.id });
    if (!run) throw problems.notFound('Run');
    if (!run.LogPath) return res.json({ text: '', truncated: false });
    const handle = await fs.open(run.LogPath, 'r').catch(() => null);
    if (!handle) return res.json({ text: '', truncated: false });
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, req.valid.query.bytes);
      const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
      return res.json({ text: buffer.toString('utf8'), truncated: size > length, size });
    } finally {
      await handle.close();
    }
  });

  r.post('/runs/:id/retry', { summary: 'Retry the failed and unprocessed records of a run', roles: CAN.operate, params: idParam, status: 202 },
    async (req, res) => {
      const parent = await db.one('SELECT Id, Status FROM pipeline.Runs WHERE Id = @id', { id: req.valid.params.id });
      if (!parent) throw problems.notFound('Run');
      if (['queued', 'running'].includes(parent.Status)) throw problems.conflict('The run is still active.', 'RUN_ACTIVE');
      const items = await db.many(
        `SELECT ri.RawRecordId FROM pipeline.RunItems ri JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId
          WHERE ri.RunId = @id AND ri.Outcome IN (N'failed', N'pending') AND rr.ProcessingStatus IN (N'failed', N'pending')`, { id: parent.Id });
      if (!items.length) throw problems.unprocessable('Nothing to retry: every record of this run was processed.', 'NOTHING_TO_RETRY');
      const run = await createRun({ runType: 'retry', rawRecordIds: items.map((i) => i.RawRecordId), parentRunId: parent.Id,
        options: { reason: 'retry' }, userId: req.user.id });
      orchestrator.wake();
      await audit(req, 'run.retried', { entityType: 'run', entityId: run.id, details: { parentRunId: parent.Id, records: items.length } });
      res.status(202).json(run);
    });

  r.post('/runs/:id/cancel', { summary: 'Cancel a queued or running run (processed records are kept)', roles: CAN.operate, params: idParam },
    async (req, res) => {
      const id = req.valid.params.id;
      const queued = await db.query(
        `UPDATE pipeline.Runs SET Status = N'cancelled', CompletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @id AND Status = N'queued'`, { id });
      if (queued.rowsAffected[0]) {
        await db.query(`UPDATE ingest.Documents SET Status = N'parsed', UpdatedAt = SYSUTCDATETIME()
                         WHERE Id IN (SELECT DocumentId FROM pipeline.RunDocuments WHERE RunId = @id) AND Status = N'queued'`, { id });
        hub.broadcast('run.finished', { runId: id, status: 'cancelled' });
      } else {
        const running = await db.query(`UPDATE pipeline.Runs SET CancelRequested = 1, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id AND Status = N'running'`, { id });
        if (!running.rowsAffected[0]) throw problems.conflict('Only queued or running runs can be cancelled.', 'RUN_NOT_ACTIVE');
        orchestrator.cancel(id);
      }
      await audit(req, 'run.cancelled', { entityType: 'run', entityId: id });
      res.status(202).json({ id, cancelRequested: true });
    });

  return router;
}
