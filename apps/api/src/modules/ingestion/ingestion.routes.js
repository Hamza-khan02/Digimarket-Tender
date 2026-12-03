import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../core/config/env.js';
import { db, sql } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam, likePattern, orderAndPage, paged, pageQuery, SqlFilter } from '../../core/http/toolkit.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { documentDir, resolveStored } from '../../core/storage.js';
import { audit } from '../audit/audit.service.js';
import { applyEdits, createManualTender } from '../tenders/tenders.service.js';
import { ALLOWED_EXTENSIONS, parseManifest, storeFile } from './ingestion.service.js';

const SORT = { created: 'd.CreatedAt', name: 'd.OriginalName', size: 'd.SizeBytes', records: 'd.RecordCount', status: 'd.Status' };

const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(env.storage.uploads, '_incoming'),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`),
  }),
  limits: { fileSize: Math.max(env.UPLOAD_MAX_MB_JSON, env.UPLOAD_MAX_MB_FILE) * 1024 * 1024, files: 21, fields: 10, fieldSize: 4 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === 'manifest' || ALLOWED_EXTENSIONS.has(ext)) return cb(null, true);
    return cb(problems.unsupported(`${ext || 'This file type'} is not accepted.`));
  },
}).fields([{ name: 'files', maxCount: 20 }, { name: 'manifest', maxCount: 1 }]);

const toDocument = (d) => ({
  id: d.Id, name: d.OriginalName, type: d.DocumentType, purpose: d.Purpose, status: d.Status, size: Number(d.SizeBytes),
  sha256: d.Sha256, records: d.RecordCount, scriptNames: d.DetectedScriptNames ? d.DetectedScriptNames.split(', ') : [],
  expectedRecords: d.ExpectedRecordCount, hasManifest: Boolean(d.HasManifest ?? d.ManifestJson), validationMessage: d.ValidationMessage,
  tenderId: d.TenderId ? Number(d.TenderId) : null, uploadedBy: d.UploaderName ? { id: d.UploadedBy, name: d.UploaderName } : undefined,
  createdAt: d.CreatedAt, updatedAt: d.UpdatedAt,
});

export function createIngestionRouter({ bridge }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/documents', 'Data Ingestion');

  r.post('/upload', {
    summary: 'Upload scraper exports (JSON) for extraction, or PDF/ZIP/XLS(X) for inspection', roles: CAN.operate,
    limit: rateLimits.upload, upload,
    body: z.object({
      purpose: z.enum(['extraction', 'inspection']).default('extraction'),
      expectedCount: z.coerce.number().int().min(1).max(10_000_000).optional(),
      manifestText: z.string().max(4 * 1024 * 1024).optional(),
    }).strict(),
    status: 201,
  }, async (req, res) => {
    const files = req.files?.files ?? [];
    const manifestFile = req.files?.manifest?.[0];
    try {
      if (!files.length) throw problems.badRequest('Choose at least one file.', 'NO_FILES');
      const { purpose, expectedCount, manifestText } = req.valid.body;
      const manifest = parseManifest(manifestFile ? await fs.readFile(manifestFile.path, 'utf8') : manifestText);
      const created = [];
      const errors = [];
      let batchMetaUsed = false;
      for (const file of files) {
        try {
          const useBatchMeta = purpose === 'extraction' && !batchMetaUsed;
          const document = await storeFile(file, {
            purpose, userId: req.user.id,
            allowedTypes: purpose === 'extraction' ? ['scraper_json'] : ['pdf', 'zip', 'xls', 'xlsx'],
            expectedCount: useBatchMeta ? expectedCount ?? null : null, manifest: useBatchMeta ? manifest : null,
          });
          batchMetaUsed ||= useBatchMeta;
          created.push(document);
        } catch (err) {
          if (!err.status) throw err;
          errors.push({ file: file.originalname, code: err.code, detail: err.message });
        }
      }
      await audit(req, 'document.uploaded', { details: { purpose, created: created.map((d) => d.id), rejected: errors.length } });
      res.status(created.length ? 201 : 422).json({ data: created, errors });
    } finally {
      await Promise.all([...files, manifestFile].filter(Boolean).map((f) => fs.rm(f.path, { force: true })));
    }
  });

  r.get('/', {
    summary: 'Upload history',
    query: z.object({ ...pageQuery(SORT), purpose: z.enum(['extraction', 'attachment', 'inspection']).optional(),
      status: z.enum(['uploaded', 'parsed', 'invalid', 'queued', 'processing', 'processed', 'failed']).optional(),
      q: z.string().max(200).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = new SqlFilter().add('d.DeletedAt IS NULL')
      .when(q.purpose, 'd.Purpose = @purpose', { purpose: q.purpose })
      .when(q.status, 'd.Status = @status', { status: q.status })
      .when(q.q, 'd.OriginalName LIKE @q', { q: q.q ? likePattern(q.q) : null })
      .when(q.from, 'd.CreatedAt >= @from', { from: q.from })
      .when(q.to, 'd.CreatedAt < DATEADD(day, 1, @to)', { to: q.to });
    const page = orderAndPage(q, SORT, 'd.Id');
    const [rows, total] = await Promise.all([
      db.many(`SELECT d.Id, d.OriginalName, d.DocumentType, d.Purpose, d.Status, d.SizeBytes, d.Sha256, d.RecordCount,
                      d.DetectedScriptNames, d.ExpectedRecordCount, CASE WHEN d.ManifestJson IS NULL THEN 0 ELSE 1 END AS HasManifest,
                      d.ValidationMessage, d.TenderId, d.UploadedBy, u.FullName AS UploaderName, d.CreatedAt, d.UpdatedAt
                 FROM ingest.Documents d JOIN iam.Users u ON u.Id = d.UploadedBy ${filter.where} ${page.clause}`,
      { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n FROM ingest.Documents d ${filter.where}`, filter.params),
    ]);
    res.json(paged(rows.map(toDocument), total.n, q));
  });

  r.get('/:id', { summary: 'Document detail with ledger and runs', params: idParam }, async (req, res) => {
    const id = req.valid.params.id;
    const doc = await db.one(`SELECT d.*, u.FullName AS UploaderName FROM ingest.Documents d JOIN iam.Users u ON u.Id = d.UploadedBy
                               WHERE d.Id = @id AND d.DeletedAt IS NULL`, { id });
    if (!doc) throw problems.notFound('Document');
    const [ledger, runs] = await Promise.all([
      db.many('SELECT ProcessingStatus, COUNT(*) AS n FROM ingest.RawRecords WHERE DocumentId = @id GROUP BY ProcessingStatus', { id }),
      db.many(`SELECT r.Id, r.RunType, r.Status, r.TotalRecords, r.ValidRecords, r.ReviewRecords, r.FailedRecords, r.CreatedAt, r.CompletedAt
                 FROM pipeline.RunDocuments rd JOIN pipeline.Runs r ON r.Id = rd.RunId WHERE rd.DocumentId = @id ORDER BY r.Id DESC`, { id }),
    ]);
    res.json({
      ...toDocument(doc),
      ledger: Object.fromEntries(ledger.map((l) => [l.ProcessingStatus, l.n])),
      runs: runs.map((x) => ({ id: x.Id, type: x.RunType, status: x.Status, total: x.TotalRecords, valid: x.ValidRecords, review: x.ReviewRecords,
        failed: x.FailedRecords, createdAt: x.CreatedAt, completedAt: x.CompletedAt })),
      inspection: doc.InspectionJson ? JSON.parse(doc.InspectionJson) : null,
      manifestSize: doc.ManifestJson ? JSON.parse(doc.ManifestJson).length : 0,
    });
  });

  r.get('/:id/records', {
    summary: 'Raw records of a scraper export with their ledger status', params: idParam,
    query: z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50),
      status: z.enum(['pending', 'valid', 'review', 'failed', 'duplicate', 'unchanged']).optional() }).strict(),
  }, async (req, res) => {
    const { page, pageSize, status } = req.valid.query;
    const params = { id: req.valid.params.id, status: status ?? null, offset: (page - 1) * pageSize, limit: pageSize };
    const where = 'WHERE r.DocumentId = @id AND (@status IS NULL OR r.ProcessingStatus = @status)';
    const [rows, total] = await Promise.all([
      db.many(`SELECT r.Id, r.RecordIndex, r.ScriptName, r.NoticeUrl, r.ProcessingStatus, r.TenderId, r.ErrorMessage, r.NoticeTextLength, r.LastRunId
                 FROM ingest.RawRecords r ${where} ORDER BY r.RecordIndex OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, params),
      db.one(`SELECT COUNT(*) AS n FROM ingest.RawRecords r ${where}`, params),
    ]);
    res.json(paged(rows.map((x) => ({ id: Number(x.Id), index: x.RecordIndex, scriptName: x.ScriptName, noticeUrl: x.NoticeUrl,
      status: x.ProcessingStatus, tenderId: x.TenderId ? Number(x.TenderId) : null, error: x.ErrorMessage, noticeTextLength: x.NoticeTextLength,
      lastRunId: x.LastRunId })), total.n, { page, pageSize }));
  });

  r.get('/:id/download', { summary: 'Download the original file', params: idParam }, async (req, res) => {
    const doc = await db.one('SELECT OriginalName, StoragePath FROM ingest.Documents WHERE Id = @id AND DeletedAt IS NULL', { id: req.valid.params.id });
    if (!doc) throw problems.notFound('Document');
    const file = resolveStored(doc.StoragePath);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) throw problems.notFound('Stored file', 'FILE_MISSING');
    res.set({
      'Content-Type': 'application/octet-stream', 'Content-Length': String(stat.size),
      'Content-Disposition': `attachment; filename="${doc.OriginalName.replace(/[^\w.-]/g, '_')}"`,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    });
    createReadStream(file).pipe(res);
  });

  r.post('/:id/inspect', {
    summary: 'Read a PDF/ZIP/XLS(X) with the engine parsers; returns candidate values with evidence', roles: CAN.operate, params: idParam,
    limit: rateLimits.runtime,
  }, async (req, res) => {
    const doc = await db.one('SELECT * FROM ingest.Documents WHERE Id = @id AND DeletedAt IS NULL', { id: req.valid.params.id });
    if (!doc) throw problems.notFound('Document');
    if (doc.DocumentType === 'scraper_json') throw problems.badRequest('Scraper exports are processed by an extraction run.', 'WRONG_PURPOSE');
    const inspection = await bridge.runOnce('inspect', { args: ['--file', resolveStored(doc.StoragePath)], timeoutMs: 180_000 });
    await db.query(`UPDATE ingest.Documents SET InspectionJson = @json, Status = N'processed', UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
      { id: doc.Id, json: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(inspection) } });
    await audit(req, 'document.inspected', { entityType: 'document', entityId: doc.Id, details: { candidates: inspection.candidates?.length ?? 0 } });
    res.json(inspection);
  });

  r.post('/:id/create-tender', {
    summary: 'Create a tender from an inspected document (values confirmed by the reviewer)', roles: CAN.operate, params: idParam, status: 201,
    body: z.object({ scriptName: z.string().regex(/^[a-z]{2}_[a-z0-9]+_(spn|ca|amd)$/), noticeText: z.string().min(50).max(1_000_000).optional(),
      fields: z.record(z.string().max(64), z.any()) }).strict(),
  }, async (req, res) => {
    const doc = await db.one('SELECT * FROM ingest.Documents WHERE Id = @id AND DeletedAt IS NULL', { id: req.valid.params.id });
    if (!doc?.InspectionJson) throw problems.unprocessable('Inspect the document first.', 'NOT_INSPECTED');
    const inspection = JSON.parse(doc.InspectionJson);
    const noticeText = req.valid.body.noticeText ?? (inspection.text || '').slice(0, 1_000_000);
    if (noticeText.length < 50) throw problems.unprocessable('The document has too little text; provide noticeText.', 'TEXT_TOO_SHORT');
    const created = await createManualTender(req, bridge, {
      scriptName: req.valid.body.scriptName, noticeText, fields: req.valid.body.fields,
      evidence: { documentId: doc.Id, documentName: doc.OriginalName, sha256: doc.Sha256 },
      comment: `Created from document ${doc.OriginalName}`,
    });
    res.status(201).json(created);
  });

  r.post('/:id/apply-candidate', {
    summary: 'Apply a candidate value from an inspected document to a tender (stored as a revision with evidence)', roles: CAN.operate,
    params: idParam,
    body: z.object({ tenderId: z.number().int().positive(), field: z.enum(['est_amount', 'earnest_money_deposit', 'notice_deadline', 'notice_no', 'currency']),
      value: z.union([z.string().max(500), z.number()]), page: z.number().int().nullable().optional(), evidence: z.string().max(1000) }).strict(),
  }, async (req, res) => {
    const doc = await db.one('SELECT Id, OriginalName, Sha256 FROM ingest.Documents WHERE Id = @id AND DeletedAt IS NULL', { id: req.valid.params.id });
    if (!doc) throw problems.notFound('Document');
    const { tenderId, field, value, page, evidence } = req.valid.body;
    const fields = { [field]: field === 'est_amount' ? Number(value) : value };
    if (field === 'est_amount') fields.netbudgetlc = Number(value);
    const result = await applyEdits(req, bridge, tenderId, {
      fields, action: 'apply_candidate', comment: `Value taken from ${doc.OriginalName}${page ? `, page ${page}` : ''}`,
      evidence: { documentId: doc.Id, documentName: doc.OriginalName, sha256: doc.Sha256, page: page ?? null, snippet: evidence },
    });
    res.json(result);
  });

  r.delete('/:id', { summary: 'Delete an unused document', roles: CAN.administer, params: idParam }, async (req, res) => {
    const id = req.valid.params.id;
    const usage = await db.one(
      `SELECT (SELECT COUNT(*) FROM pipeline.RunDocuments WHERE DocumentId = @id) AS runs,
              (SELECT COUNT(*) FROM tender.Attachments WHERE ManualDocumentId = @id) AS attachments`, { id });
    if (usage.runs || usage.attachments) throw problems.conflict('The document was used by a run or an attachment and is kept for traceability.', 'IN_USE');
    await db.query(`DELETE FROM ingest.RawRecords WHERE DocumentId = @id;
                    UPDATE ingest.Documents SET DeletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`, { id });
    await fs.rm(documentDir(id), { recursive: true, force: true });
    await audit(req, 'document.deleted', { entityType: 'document', entityId: id });
    res.status(204).end();
  });

  return router;
}
