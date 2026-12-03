/**
 * Analytics computed live from SQL Server (nothing is hard-coded or cached in the UI).
 * Time buckets are computed in SQL with deterministic expressions (weeks start on Monday,
 * independent of the server's DATEFIRST/language setting) and gap-filled here.
 */
import { db } from '../../core/db/database.js';

export const BUCKET_SQL = {
  day: (col) => `CAST(${col} AS date)`,
  week: (col) => `DATEADD(day, -(DATEDIFF(day, '19000101', ${col}) % 7), CAST(${col} AS date))`,
  month: (col) => `DATEFROMPARTS(YEAR(${col}), MONTH(${col}), 1)`,
};

export const RANGES = { '7d': { days: 7, granularity: 'day' }, '30d': { days: 30, granularity: 'day' },
  '90d': { days: 90, granularity: 'week' }, '12m': { days: 365, granularity: 'month' } };

const iso = (d) => d.toISOString().slice(0, 10);

function bucketStart(date, granularity) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (granularity === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  if (granularity === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

export function bucketsBetween(from, to, granularity) {
  const out = [];
  const cursor = bucketStart(from, granularity);
  while (cursor <= to) {
    out.push(iso(cursor));
    if (granularity === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (granularity === 'week' ? 7 : 1));
  }
  return out;
}

function pivot(rows, buckets, keys) {
  const map = new Map(buckets.map((b) => [b, Object.fromEntries(keys.map((k) => [k, 0]))]));
  for (const row of rows) {
    const bucket = iso(new Date(row.Bucket));
    if (map.has(bucket) && keys.includes(row.K)) map.get(bucket)[row.K] += row.N;
  }
  return buckets.map((bucket) => ({ bucket, ...map.get(bucket) }));
}

export async function dashboardStats() {
  const s = await db.one(`
    SELECT
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL) AS totalTenders,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND Status IN (N'valid', N'approved')) AS validated,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND Status = N'approved') AS approved,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND Status = N'review') AS review,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND Status = N'rejected') AS rejected,
      (SELECT COUNT(*) FROM pipeline.Runs WHERE Status = N'queued') AS queuedRuns,
      (SELECT COUNT(*) FROM pipeline.Runs WHERE Status = N'running') AS runningRuns,
      (SELECT COUNT(*) FROM pipeline.Runs WHERE Status IN (N'completed', N'completed_with_errors')) AS completedRuns,
      (SELECT COUNT(*) FROM pipeline.Runs WHERE Status = N'failed') AS failedRuns,
      (SELECT COUNT(*) FROM ingest.RawRecords WHERE ProcessingStatus IN (N'valid', N'review')) AS processedRecords,
      (SELECT COUNT(*) FROM ingest.RawRecords WHERE ProcessingStatus = N'failed') AS failedRecords,
      (SELECT COUNT(*) FROM ingest.RawRecords WHERE ProcessingStatus = N'pending') AS pendingRecords,
      (SELECT COUNT(*) FROM ingest.RawRecords WHERE ProcessingStatus = N'duplicate') AS duplicateRecords,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND CreatedAt >= DATEADD(day, -7, SYSUTCDATETIME())) AS newThisWeek,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND CreatedAt >= DATEADD(day, -14, SYSUTCDATETIME())
          AND CreatedAt < DATEADD(day, -7, SYSUTCDATETIME())) AS newPreviousWeek,
      (SELECT COUNT(*) FROM tender.Tenders WHERE DeletedAt IS NULL AND Status <> N'rejected'
          AND NoticeDeadline >= SYSUTCDATETIME() AND NoticeDeadline < DATEADD(day, 7, SYSUTCDATETIME())) AS closingThisWeek,
      (SELECT COUNT(*) FROM tender.Attachments WHERE Processable = 1
          AND Status IN (N'failed', N'blocked', N'archived', N'scanned', N'unreadable', N'no_boq')) AS attachmentIssues`);
  return {
    ...s,
    pendingRuns: s.queuedRuns + s.runningRuns,
    validationRate: s.totalTenders ? Math.round((s.validated / s.totalTenders) * 1000) / 10 : null,
  };
}

export async function dashboardCharts({ range = '30d', granularity }) {
  const spec = RANGES[range];
  const grain = granularity ?? spec.granularity;
  const to = new Date();
  const from = new Date(to.getTime() - spec.days * 86_400_000);
  const buckets = bucketsBetween(from, to, grain);
  const bucketRun = BUCKET_SQL[grain]('ri.UpdatedAt');
  const bucketTender = BUCKET_SQL[grain]('t.CreatedAt');
  const [throughput, created, status, bySource, reasons, attachments] = await Promise.all([
    db.many(`SELECT ${bucketRun} AS Bucket, ri.Outcome AS K, COUNT(*) AS N FROM pipeline.RunItems ri
              WHERE ri.UpdatedAt >= @from AND ri.Outcome IN (N'valid', N'review', N'failed', N'duplicate', N'unchanged')
              GROUP BY ${bucketRun}, ri.Outcome`, { from }),
    db.many(`SELECT ${bucketTender} AS Bucket, t.Status AS K, COUNT(*) AS N FROM tender.Tenders t
              WHERE t.CreatedAt >= @from AND t.DeletedAt IS NULL GROUP BY ${bucketTender}, t.Status`, { from }),
    db.many(`SELECT Status, COUNT(*) AS N FROM tender.Tenders WHERE DeletedAt IS NULL GROUP BY Status`),
    db.many(`SELECT s.Id, s.DisplayName, s.Family,
                    SUM(CASE WHEN t.Status IN (N'valid', N'approved') THEN 1 ELSE 0 END) AS Validated,
                    SUM(CASE WHEN t.Status = N'review' THEN 1 ELSE 0 END) AS Review,
                    SUM(CASE WHEN t.Status = N'rejected' THEN 1 ELSE 0 END) AS Rejected, COUNT(t.Id) AS Total
               FROM registry.Sources s LEFT JOIN tender.Tenders t ON t.SourceId = s.Id AND t.DeletedAt IS NULL
              GROUP BY s.Id, s.DisplayName, s.Family ORDER BY Total DESC`),
    db.many(`SELECT TOP (8) i.Reason, COUNT(DISTINCT i.TenderId) AS N FROM tender.ValidationIssues i
               JOIN tender.Tenders t ON t.Id = i.TenderId
              WHERE i.IsResolved = 0 AND i.Severity = N'review' AND t.DeletedAt IS NULL GROUP BY i.Reason ORDER BY N DESC`),
    db.many(`SELECT Status, COUNT(*) AS N FROM tender.Attachments WHERE Processable = 1 GROUP BY Status`),
  ]);
  return {
    range, granularity: grain, from, to,
    throughput: pivot(throughput, buckets, ['valid', 'review', 'failed', 'duplicate', 'unchanged']),
    tendersCreated: pivot(created, buckets, ['valid', 'review', 'approved', 'rejected']),
    statusSplit: status.map((x) => ({ status: x.Status, count: x.N })),
    bySource: bySource.map((x) => ({ id: x.Id, source: x.DisplayName, family: x.Family, validated: x.Validated, review: x.Review,
      rejected: x.Rejected, total: x.Total })),
    reviewReasons: reasons.map((x) => ({ reason: x.Reason, count: x.N })),
    attachments: attachments.map((x) => ({ status: x.Status, count: x.N })),
  };
}

export async function reportSummary({ from, to, sourceId }) {
  const params = { from: from ?? new Date('2000-01-01'), to: to ?? new Date('2999-01-01'), sourceId: sourceId ?? null };
  const tenderWhere = `t.DeletedAt IS NULL AND t.CreatedAt >= @from AND t.CreatedAt < DATEADD(day, 1, @to)
                       AND (@sourceId IS NULL OR t.SourceId = @sourceId)`;
  const [totals, runs, bySource, monthly, reasons, failedRecords, failedRuns, attachments] = await Promise.all([
    db.one(`SELECT COUNT(*) AS total,
                   SUM(CASE WHEN t.Status IN (N'valid', N'approved') THEN 1 ELSE 0 END) AS validated,
                   SUM(CASE WHEN t.Status = N'valid' THEN 1 ELSE 0 END) AS autoValid,
                   SUM(CASE WHEN t.Status = N'approved' THEN 1 ELSE 0 END) AS approved,
                   SUM(CASE WHEN t.Status = N'review' THEN 1 ELSE 0 END) AS review,
                   SUM(CASE WHEN t.Status = N'rejected' THEN 1 ELSE 0 END) AS rejected,
                   SUM(CASE WHEN t.IsManuallyEdited = 1 THEN 1 ELSE 0 END) AS corrected
              FROM tender.Tenders t WHERE ${tenderWhere}`, params),
    db.one(`SELECT COUNT(*) AS total,
                   SUM(CASE WHEN Status = N'completed' THEN 1 ELSE 0 END) AS completed,
                   SUM(CASE WHEN Status = N'completed_with_errors' THEN 1 ELSE 0 END) AS completedWithErrors,
                   SUM(CASE WHEN Status = N'failed' THEN 1 ELSE 0 END) AS failed,
                   SUM(CASE WHEN Status = N'cancelled' THEN 1 ELSE 0 END) AS cancelled,
                   SUM(ValidRecords + ReviewRecords) AS recordsProcessed, SUM(FailedRecords) AS recordsFailed,
                   SUM(DuplicateRecords) AS duplicates, SUM(UnchangedRecords) AS unchanged,
                   AVG(CASE WHEN CompletedAt IS NOT NULL AND StartedAt IS NOT NULL THEN DATEDIFF(second, StartedAt, CompletedAt) END) AS avgSeconds,
                   SUM(CASE WHEN CompletedAt IS NOT NULL AND StartedAt IS NOT NULL THEN DATEDIFF(second, StartedAt, CompletedAt) END) AS totalSeconds
              FROM pipeline.Runs WHERE CreatedAt >= @from AND CreatedAt < DATEADD(day, 1, @to)`, params),
    db.many(`SELECT s.Id, s.DisplayName, COUNT(t.Id) AS total,
                    SUM(CASE WHEN t.Status = N'valid' THEN 1 ELSE 0 END) AS autoValid,
                    SUM(CASE WHEN t.Status = N'approved' THEN 1 ELSE 0 END) AS approved,
                    SUM(CASE WHEN t.Status = N'review' THEN 1 ELSE 0 END) AS review,
                    SUM(CASE WHEN t.Status = N'rejected' THEN 1 ELSE 0 END) AS rejected,
                    AVG(CAST(t.OpenIssueCount AS FLOAT)) AS avgOpenIssues
               FROM registry.Sources s LEFT JOIN tender.Tenders t ON t.SourceId = s.Id AND ${tenderWhere}
              WHERE (@sourceId IS NULL OR s.Id = @sourceId)
              GROUP BY s.Id, s.DisplayName ORDER BY total DESC`, params),
    db.many(`SELECT ${BUCKET_SQL.month('t.CreatedAt')} AS Bucket, COUNT(*) AS total,
                    SUM(CASE WHEN t.Status IN (N'valid', N'approved') THEN 1 ELSE 0 END) AS validated,
                    SUM(CASE WHEN t.Status = N'review' THEN 1 ELSE 0 END) AS review,
                    SUM(CASE WHEN t.Status = N'rejected' THEN 1 ELSE 0 END) AS rejected
               FROM tender.Tenders t WHERE ${tenderWhere}
              GROUP BY ${BUCKET_SQL.month('t.CreatedAt')} ORDER BY Bucket`, params),
    db.many(`SELECT TOP (15) i.Reason, COUNT(DISTINCT i.TenderId) AS tenders,
                    SUM(CASE WHEN i.IsResolved = 1 THEN 1 ELSE 0 END) AS resolved, COUNT(*) AS occurrences
               FROM tender.ValidationIssues i JOIN tender.Tenders t ON t.Id = i.TenderId
              WHERE i.Severity = N'review' AND ${tenderWhere} GROUP BY i.Reason ORDER BY tenders DESC`, params),
    db.many(`SELECT TOP (15) LEFT(ri.ErrorMessage, 300) AS error, COUNT(*) AS records
               FROM pipeline.RunItems ri JOIN pipeline.Runs r ON r.Id = ri.RunId
              WHERE ri.Outcome = N'failed' AND r.CreatedAt >= @from AND r.CreatedAt < DATEADD(day, 1, @to)
              GROUP BY LEFT(ri.ErrorMessage, 300) ORDER BY records DESC`, params),
    db.many(`SELECT TOP (25) Id, RunType, Status, LEFT(ErrorMessage, 500) AS error, CreatedAt, CompletedAt, FailedRecords
               FROM pipeline.Runs WHERE Status IN (N'failed', N'completed_with_errors')
                AND CreatedAt >= @from AND CreatedAt < DATEADD(day, 1, @to) ORDER BY Id DESC`, params),
    db.many(`SELECT s.DisplayName AS source, a.Status AS status, COUNT(*) AS count
               FROM tender.Attachments a JOIN tender.Tenders t ON t.Id = a.TenderId JOIN registry.Sources s ON s.Id = t.SourceId
              WHERE a.Processable = 1 AND ${tenderWhere} GROUP BY s.DisplayName, a.Status ORDER BY s.DisplayName, count DESC`, params),
  ]);
  const finished = (runs.completed ?? 0) + (runs.completedWithErrors ?? 0) + (runs.failed ?? 0);
  return {
    period: { from: from ?? null, to: to ?? null, sourceId: sourceId ?? null },
    totals: { ...totals, validationRate: totals.total ? Math.round((totals.validated / totals.total) * 1000) / 10 : null },
    runs: {
      ...runs,
      successRate: finished ? Math.round((((runs.completed ?? 0) + (runs.completedWithErrors ?? 0)) / finished) * 1000) / 10 : null,
      recordsPerMinute: runs.totalSeconds ? Math.round(((runs.recordsProcessed ?? 0) / runs.totalSeconds) * 600) / 10 : null,
    },
    bySource: bySource.map((x) => ({ ...x, validatedRate: x.total ? Math.round(((x.autoValid + x.approved) / x.total) * 1000) / 10 : null,
      avgOpenIssues: x.avgOpenIssues === null ? null : Math.round(x.avgOpenIssues * 10) / 10 })),
    monthly: monthly.map((x) => ({ month: iso(new Date(x.Bucket)).slice(0, 7), total: x.total, validated: x.validated, review: x.review, rejected: x.rejected })),
    reviewReasons: reasons,
    failures: { records: failedRecords, runs: failedRuns, attachments },
  };
}
