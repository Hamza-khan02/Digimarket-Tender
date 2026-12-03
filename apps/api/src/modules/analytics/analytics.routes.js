import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { routeTable } from '../../core/http/route-builder.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { streamCsv, streamXlsx } from '../../domain/export-formatter.js';
import { audit } from '../audit/audit.service.js';
import { toRun } from '../pipeline/pipeline.routes.js';
import { TENDER_FROM, TENDER_LIST_COLUMNS, toListItem } from '../tenders/tender.queries.js';
import { dashboardCharts, dashboardStats, RANGES, reportSummary } from './analytics.service.js';

const period = { from: z.coerce.date().optional(), to: z.coerce.date().optional(), sourceId: z.coerce.number().int().positive().optional() };

const REPORT_SHEETS = {
  sources: (s) => ({
    name: 'By source',
    columns: [
      { header: 'Source', value: (r) => r.DisplayName, width: 34 }, { header: 'Tenders', value: (r) => r.total },
      { header: 'Valid (auto)', value: (r) => r.autoValid }, { header: 'Approved', value: (r) => r.approved },
      { header: 'In review', value: (r) => r.review }, { header: 'Rejected', value: (r) => r.rejected },
      { header: 'Validated %', value: (r) => r.validatedRate }, { header: 'Avg open issues', value: (r) => r.avgOpenIssues },
    ],
    rows: s.bySource,
  }),
  monthly: (s) => ({
    name: 'Monthly',
    columns: [{ header: 'Month', value: (r) => r.month }, { header: 'Tenders', value: (r) => r.total },
      { header: 'Validated', value: (r) => r.validated }, { header: 'Review', value: (r) => r.review }, { header: 'Rejected', value: (r) => r.rejected }],
    rows: s.monthly,
  }),
  reasons: (s) => ({
    name: 'Review reasons',
    columns: [{ header: 'Reason', value: (r) => r.Reason, width: 40 }, { header: 'Tenders', value: (r) => r.tenders },
      { header: 'Occurrences', value: (r) => r.occurrences }, { header: 'Resolved', value: (r) => r.resolved }],
    rows: s.reviewReasons,
  }),
  failures: (s) => ({
    name: 'Failures',
    columns: [{ header: 'Error', value: (r) => r.error, width: 90 }, { header: 'Records', value: (r) => r.records }],
    rows: s.failures.records,
  }),
  summary: (s) => ({
    name: 'Summary',
    columns: [{ header: 'Metric', value: (r) => r[0], width: 36 }, { header: 'Value', value: (r) => r[1], width: 18 }],
    rows: [
      ['Tenders', s.totals.total], ['Validated (valid + approved)', s.totals.validated], ['Valid automatically', s.totals.autoValid],
      ['Approved by reviewers', s.totals.approved], ['In review', s.totals.review], ['Rejected', s.totals.rejected],
      ['Manually corrected', s.totals.corrected], ['Validation rate %', s.totals.validationRate], ['Runs', s.runs.total],
      ['Runs completed', s.runs.completed], ['Runs completed with errors', s.runs.completedWithErrors], ['Runs failed', s.runs.failed],
      ['Run success rate %', s.runs.successRate], ['Records processed', s.runs.recordsProcessed], ['Records failed', s.runs.recordsFailed],
      ['Duplicates skipped', s.runs.duplicates], ['Unchanged skipped (incremental)', s.runs.unchanged],
      ['Average run duration (s)', s.runs.avgSeconds], ['Records per minute', s.runs.recordsPerMinute],
    ],
  }),
};

export function createAnalyticsRouter() {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1', 'Insights & Reports');

  r.get('/dashboard/stats', { summary: 'KPI cards (live from SQL Server)' }, async (_req, res) => res.json(await dashboardStats()));

  r.get('/dashboard/charts', {
    summary: 'Chart series with gap-filled time buckets',
    query: z.object({ range: z.enum(Object.keys(RANGES)).default('30d'), granularity: z.enum(['day', 'week', 'month']).optional() }).strict(),
  }, async (req, res) => res.json(await dashboardCharts(req.valid.query)));

  r.get('/dashboard/recent-tenders', { summary: 'Latest tenders' }, async (req, res) => {
    const rows = await db.many(`SELECT TOP (8) ${TENDER_LIST_COLUMNS} ${TENDER_FROM} WHERE t.DeletedAt IS NULL ORDER BY t.UpdatedAt DESC, t.Id DESC`,
      { me: req.user.id });
    res.json({ data: rows.map(toListItem) });
  });

  r.get('/dashboard/recent-runs', { summary: 'Latest pipeline runs' }, async (_req, res) => {
    const rows = await db.many(`SELECT TOP (6) r.*, u.FullName AS CreatorName FROM pipeline.Runs r LEFT JOIN iam.Users u ON u.Id = r.CreatedBy ORDER BY r.Id DESC`);
    res.json({ data: rows.map(toRun) });
  });

  r.get('/dashboard/recent-documents', { summary: 'Latest uploads' }, async (_req, res) => {
    const rows = await db.many(
      `SELECT TOP (6) d.Id, d.OriginalName, d.DocumentType, d.Purpose, d.Status, d.SizeBytes, d.RecordCount, d.CreatedAt, d.UploadedBy, u.FullName
         FROM ingest.Documents d JOIN iam.Users u ON u.Id = d.UploadedBy WHERE d.DeletedAt IS NULL ORDER BY d.Id DESC`);
    res.json({ data: rows.map((d) => ({ id: d.Id, name: d.OriginalName, type: d.DocumentType, purpose: d.Purpose, status: d.Status,
      size: Number(d.SizeBytes), records: d.RecordCount, createdAt: d.CreatedAt, uploadedBy: { id: d.UploadedBy, name: d.FullName } })) });
  });

  r.get('/reports/summary', { summary: 'Extraction, validation, source and failure report', query: z.object(period).strict() },
    async (req, res) => res.json(await reportSummary(req.valid.query)));

  r.get('/reports/export', {
    summary: 'Export a report as CSV or XLSX (XLSX "summary" contains every sheet)', limit: rateLimits.export,
    query: z.object({ ...period, type: z.enum(['summary', 'sources', 'monthly', 'reasons', 'failures']).default('summary'),
      format: z.enum(['csv', 'xlsx']).default('xlsx') }).strict(),
  }, async (req, res) => {
    const { type, format, ...filters } = req.valid.query;
    const summary = await reportSummary(filters);
    const stamp = new Date().toISOString().slice(0, 10);
    await audit(req, 'report.exported', { details: { type, format } });
    if (format === 'xlsx') {
      const sheets = type === 'summary' ? Object.values(REPORT_SHEETS).map((build) => build(summary)).reverse() : [REPORT_SHEETS[type](summary)];
      return streamXlsx(res, `prism-report-${type}-${stamp}.xlsx`, sheets);
    }
    const sheet = REPORT_SHEETS[type](summary);
    return streamCsv(res, `prism-report-${type}-${stamp}.csv`, sheet.columns, sheet.rows);
  });

  return router;
}
