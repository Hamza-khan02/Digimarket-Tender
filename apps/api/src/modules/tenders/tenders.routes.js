import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../core/config/env.js';
import { db, sql, withTransaction } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { etagOf, orderAndPage, paged, pageQuery, requireIfMatch } from '../../core/http/toolkit.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { decompressText, readMagic, resolveStored } from '../../core/storage.js';
import { ATTACHMENT_STATUS_HELP, isProcessableFamily, sourceFamily } from '../../domain/index.js';
import { streamCsv, streamXlsx, setDownloadHeaders } from '../../domain/export-formatter.js';
import { createRun } from '../../orchestration/extraction-orchestrator.js';
import { audit } from '../audit/audit.service.js';
import { storeFile } from '../ingestion/ingestion.service.js';
import * as review from '../review/review.service.js';
import * as repo from './tender.repository.js';
import { buildTenderFilter, TENDER_FROM, TENDER_LIST_COLUMNS, TENDER_SORT, tenderFilterShape, toListItem } from './tender.queries.js';
import * as tenders from './tenders.service.js';

const big = (value) => ({ type: sql.BigInt, value });
const tenderId = z.object({ id: z.coerce.number().int().positive() }).strict();
const attachmentParams = z.object({ id: z.coerce.number().int().positive(), attId: z.coerce.number().int().positive() }).strict();

const fieldValue = z.union([z.string().max(100_000), z.number(), z.boolean(), z.null(), z.array(z.any()), z.record(z.string(), z.any())]);

const EXPORT_COLUMNS = [
  { header: 'Tender ID', value: (r) => tenders.tenderCode(r.Id), width: 14 },
  { header: 'Title', value: (r) => r.Title, width: 60 },
  { header: 'Organization', value: (r) => r.OrganizationName, width: 40 },
  { header: 'Source', value: (r) => r.SourceName, width: 28 },
  { header: 'Reference', value: (r) => r.NoticeNo, width: 24 },
  { header: 'Published', value: (r) => r.PublishDate },
  { header: 'Closing', value: (r) => r.NoticeDeadline },
  { header: 'Deadline assumed', value: (r) => (r.IsDeadlineAssumed ? 'yes' : 'no') },
  { header: 'Estimated value', value: (r) => (r.EstAmount === null ? null : Number(r.EstAmount)) },
  { header: 'Currency', value: (r) => r.Currency, width: 10 },
  { header: 'EMD', value: (r) => r.EarnestMoneyDeposit },
  { header: 'Contract duration', value: (r) => r.ContractDuration },
  { header: 'CPV codes', value: (r) => r.CpvSummary, width: 30 },
  { header: 'Country', value: (r) => r.PerformanceCountry, width: 10 },
  { header: 'Language', value: (r) => r.MainLanguage, width: 10 },
  { header: 'Status', value: (r) => r.Status, width: 12 },
  { header: 'Open issues', value: (r) => r.OpenIssueCount },
  { header: 'Notice URL', value: (r) => r.NoticeUrl, width: 50 },
  { header: 'Identifier', value: (r) => r.Identifier, width: 50 },
  { header: 'Created', value: (r) => r.CreatedAt },
];

const MAX_EXPORT_ROWS = 50_000;

/** Pages through the filtered tenders in chunks (keeps memory flat for large exports). */
async function* exportRows(filter, sortClause, columns, chunk = 1000) {
  for (let offset = 0; offset < MAX_EXPORT_ROWS; offset += chunk) {
    const rows = await db.many(
      `SELECT ${columns} ${TENDER_FROM} ${filter.where} ORDER BY ${sortClause}, t.Id OFFSET @off ROWS FETCH NEXT @take ROWS ONLY`,
      { ...filter.params, off: offset, take: chunk },
    );
    yield* rows;
    if (rows.length < chunk) return;
  }
}

const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: path.join(env.storage.uploads, '_incoming'),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`),
  }),
  limits: { fileSize: env.UPLOAD_MAX_MB_FILE * 1024 * 1024, files: 1, fields: 5 },
}).single('file');

export function createTendersRouter({ bridge, orchestrator }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/tenders', 'Tenders');

  r.get('/', {
    summary: 'Tender Registry (search, filter, sort, paginate)',
    query: z.object({ ...pageQuery(TENDER_SORT, { sort: 'published' }), ...tenderFilterShape }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = buildTenderFilter(q, req.user.id);
    const page = orderAndPage(q, TENDER_SORT, 't.Id');
    const [rows, total] = await Promise.all([
      db.many(`SELECT ${TENDER_LIST_COLUMNS} ${TENDER_FROM} ${filter.where} ${page.clause}`, { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n ${TENDER_FROM} ${filter.where}`, filter.params),
    ]);
    res.json(paged(rows.map(toListItem), total.n, q));
  });

  r.get('/export', {
    summary: 'Export filtered tenders (CSV, XLSX or engine-shaped JSON)', limit: rateLimits.export,
    query: z.object({ format: z.enum(['csv', 'xlsx', 'json']).default('csv'), sort: z.enum(Object.keys(TENDER_SORT)).default('published'),
      order: z.enum(['asc', 'desc']).default('desc'), ...tenderFilterShape }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = buildTenderFilter(q, req.user.id);
    const sortClause = `${TENDER_SORT[q.sort]} ${q.order === 'asc' ? 'ASC' : 'DESC'}`;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    await audit(req, 'tender.exported', { details: { format: q.format, filters: { ...q, format: undefined } } });
    if (q.format === 'json') {
      // The engine's own output shape (the out/valid layout), ready for the S3 hand-off.
      setDownloadHeaders(res, `prism-tenders-${stamp}.json`, 'application/json; charset=utf-8');
      res.write('[\n');
      let first = true;
      for await (const row of exportRows(filter, sortClause,
        't.Id, t.RecordJson, t.NoticeTextMode, t.AttachmentText, t.RawRecordId, (SELECT NoticeTextZ FROM ingest.RawRecords rr WHERE rr.Id = t.RawRecordId) AS NoticeTextZ', 200)) {
        const notice = row.NoticeTextMode === 'inline' ? null
          : (decompressText(row.NoticeTextZ) ?? '') + (row.AttachmentText ? `\n${row.AttachmentText}` : '');
        res.write(`${first ? '' : ',\n'}${notice === null ? row.RecordJson : tenders.spliceNoticeText(row.RecordJson, notice)}`);
        first = false;
      }
      res.end('\n]\n');
      return;
    }
    const columns = `${TENDER_LIST_COLUMNS}, t.EarnestMoneyDeposit, t.ContractDuration, t.NoticeUrl, t.Identifier`;
    if (q.format === 'xlsx') {
      await streamXlsx(res, `prism-tenders-${stamp}.xlsx`, [{ name: 'Tenders', columns: EXPORT_COLUMNS, rows: exportRows(filter, sortClause, columns) }]);
    } else {
      await streamCsv(res, `prism-tenders-${stamp}.csv`, EXPORT_COLUMNS, exportRows(filter, sortClause, columns));
    }
  });

  r.post('/', {
    summary: 'Create a tender manually (built by the engine composer)', roles: CAN.operate, status: 201,
    body: z.object({
      scriptName: z.string().regex(/^[a-z]{2}_[a-z0-9]+_(spn|ca|amd)$/), noticeText: z.string().min(50).max(1_000_000),
      fields: z.record(z.string().max(64), fieldValue), comment: z.string().max(2000).optional(),
    }).strict(),
  }, async (req, res) => {
    const created = await tenders.createManualTender(req, bridge, req.valid.body);
    res.status(201).json(created);
  });

  r.post('/bulk', {
    summary: 'Bulk approve / reject / assign / reprocess / delete', roles: CAN.operate,
    body: z.object({
      action: z.enum(['approve', 'reject', 'assign', 'reprocess', 'delete']),
      ids: z.array(z.number().int().positive()).min(1).max(500),
      note: z.string().trim().max(1000).optional(),
      userId: z.number().int().positive().nullable().optional(),
      dueAt: z.coerce.date().nullable().optional(),
    }).strict(),
  }, async (req, res) => {
    const { action, ids, note, userId, dueAt } = req.valid.body;
    if (action === 'reprocess') return res.json(await review.queueReprocess(req, orchestrator, ids, { refresh: false }));
    if (action === 'delete' && req.user.role !== 'Admin') throw problems.forbidden('Only administrators can delete tenders.');
    if (action === 'reject' && (!note || note.length < 3)) throw problems.unprocessable('Give a reason for the rejection.', 'REASON_REQUIRED');
    const assignee = action === 'assign' ? await review.assertAssignable(userId ?? null) : null;
    const results = [];
    await withTransaction(async (tx) => {
      for (const id of ids) {
        try {
          if (action === 'approve') await review.approveInTx(tx, req.user, id, { note });
          else if (action === 'reject') await review.rejectInTx(tx, req.user, id, { reason: note });
          else if (action === 'assign') await review.assignInTx(tx, req.user, id, { userId: userId ?? null, dueAt });
          else if (action === 'delete') {
            const done = await tx.query(`UPDATE tender.Tenders SET DeletedAt = SYSUTCDATETIME(), DeletedBy = @userId WHERE Id = @id AND DeletedAt IS NULL`,
              { id: big(id), userId: req.user.id });
            if (!done.rowsAffected[0]) throw problems.notFound('Tender');
            await repo.addRevision(tx, { tenderId: id, action: 'delete', comment: note, userId: req.user.id });
          }
          results.push({ id, ok: true });
        } catch (err) {
          if (!err.status) throw err;            // unexpected failure: roll the whole batch back
          results.push({ id, ok: false, code: err.code, detail: err.message });
        }
      }
    });
    if (action === 'assign' && assignee) await review.notifyAssignment(req.user, assignee, results.filter((x) => x.ok).map((x) => x.id));
    await audit(req, `tender.bulk_${action}`, { details: { ids, ok: results.filter((x) => x.ok).length } });
    res.json({ action, results, succeeded: results.filter((x) => x.ok).length, skipped: results.filter((x) => !x.ok).length });
  });

  r.get('/:id', { summary: 'Tender detail (send the ETag back as If-Match when editing)', params: tenderId }, async (req, res) => {
    const id = req.valid.params.id;
    const t = await tenders.loadTender(id);
    const [issues, attachments, cpvs, parent, amendments, results, watch, reviewer] = await Promise.all([
      db.many(`SELECT i.*, u.FullName AS ResolvedByName FROM tender.ValidationIssues i LEFT JOIN iam.Users u ON u.Id = i.ResolvedBy
                WHERE i.TenderId = @id ORDER BY i.IsResolved, CASE i.Severity WHEN N'review' THEN 0 ELSE 1 END, i.Id`, { id: big(id) }),
      db.many(`SELECT Id, Url, FileName, FileDescription, FileType, Role, Processable, Status, Detail, Source, Attempts, LastAttemptAt,
                      SizeBytes, Sha256, ManualDocumentId, CASE WHEN OcrText IS NULL THEN 0 ELSE 1 END AS HasOcr,
                      (SELECT COUNT(*) FROM tender.Attachments x WHERE x.Sha256 = a.Sha256 AND x.TenderId <> a.TenderId) AS SharedWith
                 FROM tender.Attachments a WHERE TenderId = @id ORDER BY Processable DESC, Id`, { id: big(id) }),
      db.many('SELECT CpvCode FROM tender.TenderCpvs WHERE TenderId = @id ORDER BY CpvCode', { id: big(id) }),
      t.ParentTenderId ? db.one(`SELECT Id, LEFT(COALESCE(NoticeTitle, LocalTitle), 300) AS Title, Status FROM tender.Tenders WHERE Id = @p`, { p: big(t.ParentTenderId) }) : null,
      db.many(`SELECT Id, LEFT(COALESCE(NoticeTitle, LocalTitle), 300) AS Title, Status, PublishDate FROM tender.Tenders
                WHERE ParentTenderId = @id AND DeletedAt IS NULL ORDER BY PublishDate`, { id: big(id) }),
      db.many(`SELECT TOP (10) Id, RunId, Outcome, AttachmentStatus, CreatedAt FROM pipeline.ExtractionResults
                WHERE TenderId = @id ORDER BY CreatedAt DESC, Id DESC`, { id: big(id) }),
      db.one('SELECT 1 AS watched FROM workspace.Watchlist WHERE TenderId = @id AND UserId = @me', { id: big(id), me: req.user.id }),
      t.ReviewedBy ? db.one('SELECT FullName FROM iam.Users WHERE Id = @u', { u: t.ReviewedBy }) : null,
    ]);
    const assignee = t.AssignedTo ? await db.one('SELECT Id, FullName FROM iam.Users WHERE Id = @u', { u: t.AssignedTo }) : null;
    const record = JSON.parse(t.RecordJson);
    delete record.notice_text;
    const family = t.Family ?? sourceFamily(t.ScriptName);
    res.set('ETag', etagOf(t.RowVer));
    res.json({
      id: Number(t.Id), code: tenders.tenderCode(t.Id), status: t.Status, scriptName: t.ScriptName, docKind: t.DocKind,
      source: t.SourceId ? { id: t.SourceId, name: t.SourceName, family } : null,
      title: t.NoticeTitle ?? t.LocalTitle, localTitle: t.LocalTitle, organization: t.OrganizationName, reference: t.NoticeNo,
      publishedAt: t.PublishDate, closingAt: t.NoticeDeadline, isDeadlineAssumed: Boolean(t.IsDeadlineAssumed),
      estimatedValue: t.EstAmount === null ? null : Number(t.EstAmount), currency: t.Currency, language: t.MainLanguage,
      country: t.PerformanceCountry, noticeUrl: t.NoticeUrl, identifier: t.Identifier, attachmentStatus: t.AttachmentStatus,
      openIssues: t.OpenIssueCount, schemaErrors: t.SchemaErrorCount, isManual: Boolean(t.IsManual), edited: Boolean(t.IsManuallyEdited),
      corrigendumPending: Boolean(t.CorrigendumPending), watched: Boolean(watch),
      assignee: assignee ? { id: assignee.Id, name: assignee.FullName, assignedAt: t.AssignedAt, dueAt: t.AssignmentDueAt } : null,
      decision: t.ReviewedBy ? { by: reviewer?.FullName, at: t.ReviewedAt, note: t.DecisionNote } : null,
      createdAt: t.CreatedAt, updatedAt: t.UpdatedAt, etag: etagOf(t.RowVer),
      capabilities: {
        reprocess: Boolean(t.RawRecordId) && !t.IsManual,
        attachmentActions: Boolean(t.RawRecordId) && !t.IsManual && isProcessableFamily(family, t.DocKind),
      },
      record,
      cpvs: cpvs.map((c) => c.CpvCode),
      issues: issues.map((i) => ({ id: Number(i.Id), field: i.Field, path: i.Path, reason: i.Reason, detail: i.Detail, severity: i.Severity,
        origin: i.Origin, resolved: Boolean(i.IsResolved), resolvedBy: i.ResolvedByName, resolvedAt: i.ResolvedAt, note: i.ResolutionNote,
        createdAt: i.CreatedAt })),
      attachments: attachments.map((a) => ({ id: Number(a.Id), url: a.Url, fileName: a.FileName, description: a.FileDescription,
        fileType: a.FileType, role: a.Role, processable: Boolean(a.Processable), status: a.Status, detail: a.Detail,
        help: ATTACHMENT_STATUS_HELP[a.Status] ?? null, source: a.Source, attempts: a.Attempts, lastAttemptAt: a.LastAttemptAt,
        size: a.SizeBytes === null ? null : Number(a.SizeBytes), sha256: a.Sha256, manual: Boolean(a.ManualDocumentId),
        hasOcr: Boolean(a.HasOcr), sharedWithOtherTenders: a.SharedWith })),
      parent: parent ? { id: Number(parent.Id), code: tenders.tenderCode(parent.Id), title: parent.Title, status: parent.Status } : null,
      amendments: amendments.map((a) => ({ id: Number(a.Id), code: tenders.tenderCode(a.Id), title: a.Title, status: a.Status, publishedAt: a.PublishDate })),
      results: results.map((x) => ({ id: Number(x.Id), runId: x.RunId, outcome: x.Outcome, attachmentStatus: x.AttachmentStatus, createdAt: x.CreatedAt })),
    });
  });

  r.get('/:id/notice-text', { summary: 'Full notice text exactly as the engine produced it', params: tenderId }, async (req, res) => {
    const t = await tenders.loadTender(req.valid.params.id);
    const text = await tenders.fullNoticeText(t);
    res.set('Cache-Control', 'private, no-store').json({ text, length: text.length, mode: t.NoticeTextMode });
  });

  r.put('/:id', {
    summary: 'Correct fields (requires If-Match); revalidated by the engine', roles: CAN.operate, params: tenderId,
    body: z.object({ fields: z.record(z.string().max(64), fieldValue).optional(), record: z.record(z.string(), z.any()).optional(),
      comment: z.string().max(2000).optional() }).strict().refine((b) => b.fields || b.record, 'Send fields or record'),
  }, async (req, res) => {
    if (req.valid.body.record && req.user.role !== 'Admin') throw problems.forbidden('Only administrators can replace the full record.');
    const rowVersion = requireIfMatch(req);
    const result = await tenders.applyEdits(req, bridge, req.valid.params.id, { ...req.valid.body, rowVersion });
    if (result.rowVersion) res.set('ETag', etagOf(result.rowVersion));
    res.json({ ...result, rowVersion: undefined });
  });

  r.delete('/:id', { summary: 'Delete a tender (soft delete, audited)', roles: CAN.administer, params: tenderId }, async (req, res) => {
    const id = req.valid.params.id;
    await withTransaction(async (tx) => {
      const done = await tx.query('UPDATE tender.Tenders SET DeletedAt = SYSUTCDATETIME(), DeletedBy = @userId WHERE Id = @id AND DeletedAt IS NULL',
        { id: big(id), userId: req.user.id });
      if (!done.rowsAffected[0]) throw problems.notFound('Tender');
      await repo.addRevision(tx, { tenderId: id, action: 'delete', userId: req.user.id });
    });
    await audit(req, 'tender.deleted', { entityType: 'tender', entityId: id });
    res.status(204).end();
  });

  r.get('/:id/history', { summary: 'Revision history (manual corrections, decisions, re-extractions)', params: tenderId }, async (req, res) => {
    const rows = await db.many(
      `SELECT r.*, u.FullName FROM tender.Revisions r LEFT JOIN iam.Users u ON u.Id = r.RevisedBy
        WHERE r.TenderId = @id ORDER BY r.RevisedAt DESC, r.Id DESC`, { id: big(req.valid.params.id) });
    const parse = (v) => (v === null ? undefined : JSON.parse(v));
    res.json({ data: rows.map((x) => ({ id: Number(x.Id), action: x.Action, field: x.FieldPath, oldValue: parse(x.OldValueJson),
      newValue: parse(x.NewValueJson), comment: x.Comment, evidence: parse(x.EvidenceJson), by: x.FullName ?? 'PRISM pipeline',
      at: x.RevisedAt })) });
  });

  r.post('/:id/revalidate', { summary: 'Revalidate with the engine validator', roles: CAN.operate, params: tenderId, limit: rateLimits.runtime },
    async (req, res) => res.json(await tenders.revalidate(req, bridge, req.valid.params.id)));

  r.post('/:id/reprocess', {
    summary: 'Run the engine again for this tender', roles: CAN.operate, params: tenderId,
    body: z.object({ refreshAttachments: z.boolean().default(false) }).strict(),
  }, async (req, res) => res.status(202).json(await review.queueReprocess(req, orchestrator, [req.valid.params.id],
    { refresh: req.valid.body.refreshAttachments })));

  r.get('/:id/results/:resultId', {
    summary: 'One extraction result (for comparing with the current record)',
    params: z.object({ id: z.coerce.number().int().positive(), resultId: z.coerce.number().int().positive() }).strict(),
  }, async (req, res) => {
    const row = await db.one('SELECT * FROM pipeline.ExtractionResults WHERE Id = @r AND TenderId = @id',
      { r: big(req.valid.params.resultId), id: big(req.valid.params.id) });
    if (!row) throw problems.notFound('Extraction result');
    const record = row.RecordJson ? JSON.parse(row.RecordJson) : null;
    if (record) delete record.notice_text;
    res.json({ id: Number(row.Id), runId: row.RunId, outcome: row.Outcome, createdAt: row.CreatedAt, record,
      reviewReasons: JSON.parse(row.ReviewReasonsJson ?? '[]'), notes: JSON.parse(row.NotesJson ?? '[]'),
      fetches: JSON.parse(row.FetchesJson ?? '[]'), attachment: { status: row.AttachmentStatus, detail: row.AttachmentDetail } });
  });

  r.post('/:id/accept-result', {
    summary: 'Accept a newer extraction that was kept aside (requires If-Match)', roles: CAN.operate, params: tenderId,
    body: z.object({ resultId: z.number().int().positive() }).strict(),
  }, async (req, res) => {
    await tenders.acceptResult(req, req.valid.params.id, req.valid.body.resultId, requireIfMatch(req));
    res.status(204).end();
  });

  r.post('/:id/link-parent', {
    summary: 'Link an amendment to its parent tender (or unlink with null)', roles: CAN.operate, params: tenderId,
    body: z.object({ parentId: z.number().int().positive().nullable() }).strict(),
  }, async (req, res) => {
    const id = req.valid.params.id;
    const { parentId } = req.valid.body;
    if (parentId === id) throw problems.badRequest('A tender cannot be its own parent.', 'INVALID_PARENT');
    await withTransaction(async (tx) => {
      if (parentId) {
        const parent = await tx.one('SELECT Id, ParentTenderId FROM tender.Tenders WHERE Id = @p AND DeletedAt IS NULL', { p: big(parentId) });
        if (!parent) throw problems.notFound('Parent tender');
        if (Number(parent.ParentTenderId) === id) throw problems.badRequest('That would create a cycle.', 'INVALID_PARENT');
        await tx.query('UPDATE tender.Tenders SET CorrigendumPending = 1, UpdatedAt = SYSUTCDATETIME() WHERE Id = @p', { p: big(parentId) });
        await repo.addIssue(tx, parentId, { field: 'attachments', reason: 'corrigendum_received', severity: 'info',
          detail: `Linked amendment ${tenders.tenderCode(id)} by ${req.user.fullName}.` });
      }
      const done = await tx.query('UPDATE tender.Tenders SET ParentTenderId = @p, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id AND DeletedAt IS NULL',
        { p: big(parentId), id: big(id) });
      if (!done.rowsAffected[0]) throw problems.notFound('Tender');
      await repo.addRevision(tx, { tenderId: id, action: 'link_parent', newValue: parentId, userId: req.user.id });
    });
    res.status(204).end();
  });

  r.post('/:id/assign', {
    summary: 'Assign the tender to a reviewer (null to unassign)', roles: CAN.operate, params: tenderId,
    body: z.object({ userId: z.number().int().positive().nullable(), dueAt: z.coerce.date().nullable().optional() }).strict(),
  }, async (req, res) => {
    const assignee = await review.assertAssignable(req.valid.body.userId);
    await withTransaction((tx) => review.assignInTx(tx, req.user, req.valid.params.id, req.valid.body));
    await review.notifyAssignment(req.user, assignee, [req.valid.params.id]);
    res.status(204).end();
  });

  /* ---- attachments ------------------------------------------------------------------- */
  async function loadAttachment(id, attId) {
    const attachment = await db.one(
      `SELECT a.*, t.ScriptName, t.DocKind, t.IsManual, t.RawRecordId FROM tender.Attachments a JOIN tender.Tenders t ON t.Id = a.TenderId
        WHERE a.Id = @attId AND a.TenderId = @id AND t.DeletedAt IS NULL`, { attId: big(attId), id: big(id) });
    if (!attachment) throw problems.notFound('Attachment');
    return attachment;
  }

  r.post('/:id/attachments/:attId/upload', {
    summary: 'Upload the correct file for an attachment (blocked / archived / wrong), then reprocess', roles: CAN.operate,
    params: attachmentParams, upload: attachmentUpload, limit: rateLimits.upload,
  }, async (req, res) => {
    const { id, attId } = req.valid.params;
    try {
      if (!req.file) throw problems.badRequest('Attach the file in the "file" field.', 'FILE_REQUIRED');
      const attachment = await loadAttachment(id, attId);
      if (!attachment.Processable || attachment.IsManual || !attachment.RawRecordId) {
        throw problems.unprocessable('The engine does not read this attachment, so a manual file would have no effect.', 'NOT_PROCESSABLE');
      }
      const expected = attachment.Role === 'nit_pdf' ? ['pdf'] : ['zip', 'xls', 'xlsx'];
      const document = await storeFile(req.file, { purpose: 'attachment', userId: req.user.id, allowedTypes: expected,
        tenderId: id, attachmentId: attId });
      await db.query(
        `UPDATE tender.Attachments SET ManualDocumentId = @doc, Status = N'pending', Detail = N'Manual file uploaded - reprocessing',
            UpdatedAt = SYSUTCDATETIME() WHERE Id = @attId`, { doc: document.id, attId: big(attId) });
      const run = await review.queueReprocess(req, orchestrator, [id]);
      await audit(req, 'attachment.manual_upload', { entityType: 'tender', entityId: id, details: { attachmentId: attId, documentId: document.id } });
      res.status(202).json({ document, runId: run.runId });
    } finally {
      if (req.file) await fs.rm(req.file.path, { force: true });
    }
  });

  r.post('/:id/attachments/:attId/retry', {
    summary: 'Download the attachment again and reprocess', roles: CAN.operate, params: attachmentParams,
  }, async (req, res) => {
    const attachment = await loadAttachment(req.valid.params.id, req.valid.params.attId);
    if (!attachment.Processable || !attachment.RawRecordId) throw problems.unprocessable('This attachment is not processed by the engine.', 'NOT_PROCESSABLE');
    const run = await createRun({ runType: 'reprocess', rawRecordIds: [attachment.RawRecordId],
      options: { force: true, refreshUrls: [attachment.Url], reason: 'attachment_retry' }, userId: req.user.id });
    orchestrator.wake();
    res.status(202).json({ runId: run.id });
  });

  r.get('/:id/attachments/:attId/file', {
    summary: 'Stream the downloaded or uploaded attachment (PDF inline for the viewer)', params: attachmentParams,
    query: z.object({ inline: z.enum(['1', '0']).optional() }).strict(),
  }, async (req, res) => {
    const attachment = await loadAttachment(req.valid.params.id, req.valid.params.attId);
    let file = null;
    if (attachment.ManualDocumentId) {
      const doc = await db.one('SELECT StoragePath FROM ingest.Documents WHERE Id = @id', { id: attachment.ManualDocumentId });
      if (doc) file = resolveStored(doc.StoragePath);
    } else if (attachment.CacheFile && /^[0-9a-f]{40}\.[a-z0-9]{2,5}$/.test(attachment.CacheFile)) {
      file = path.join(env.storage.cache, attachment.CacheFile);
    }
    if (!file) throw problems.notFound('Attachment file', 'ATTACHMENT_FILE_NOT_AVAILABLE');
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) throw problems.notFound('Attachment file', 'ATTACHMENT_FILE_NOT_AVAILABLE');
    const isPdf = (await readMagic(file, 4)).toString('latin1') === '%PDF';
    const inline = isPdf && req.valid.query.inline === '1';
    const name = (attachment.FileName || path.basename(file)).replace(/[^\w.-]/g, '_');
    res.set({
      'Content-Type': isPdf ? 'application/pdf' : 'application/octet-stream',
      'Content-Length': String(stat.size),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}${isPdf && !name.toLowerCase().endsWith('.pdf') ? '.pdf' : ''}"`,
      'Content-Security-Policy': 'sandbox',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    createReadStream(file).pipe(res);
  });

  r.get('/:id/attachments/:attId/ocr', { summary: 'OCR text of a scanned NIT PDF', params: attachmentParams }, async (req, res) => {
    const attachment = await loadAttachment(req.valid.params.id, req.valid.params.attId);
    if (!attachment.OcrText) throw problems.notFound('OCR text');
    res.json({ text: attachment.OcrText });
  });

  return router;
}
