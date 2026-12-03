/** Shared tender listing: filters, sorting, row mapping (registry, validated, review, export). */
import { z } from 'zod';
import { sql } from '../../core/db/database.js';
import { likePattern, SqlFilter } from '../../core/http/toolkit.js';
import { tenderCode } from './tenders.service.js';

export const TENDER_SORT = {
  id: 't.Id', title: 't.LocalTitle', organization: 't.OrganizationName', source: 's.DisplayName', reference: 't.NoticeNo',
  published: 't.PublishDate', closing: 't.NoticeDeadline', value: 't.EstAmount', status: 't.Status', issues: 't.OpenIssueCount',
  created: 't.CreatedAt', updated: 't.UpdatedAt',
};

const STATUSES = ['valid', 'review', 'approved', 'rejected'];
const csvList = (allowed) => z.string().max(200).transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean))
  .refine((list) => list.every((x) => allowed.includes(x)), 'invalid value');

export const tenderFilterShape = {
  q: z.string().trim().max(200).optional(),
  sourceId: z.coerce.number().int().positive().optional(),
  status: csvList([...STATUSES, 'validated']).optional(),
  dateField: z.enum(['published', 'closing', 'created']).default('published'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  minValue: z.coerce.number().min(0).optional(),
  maxValue: z.coerce.number().min(0).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase()).optional(),
  cpv: z.string().regex(/^\d{2,8}$/).optional(),
  country: z.string().regex(/^[A-Za-z]{2}$/).transform((v) => v.toUpperCase()).optional(),
  language: z.string().regex(/^[A-Za-z]{2,8}$/).transform((v) => v.toUpperCase()).optional(),
  assignee: z.union([z.enum(['me', 'unassigned']), z.coerce.number().int().positive()]).optional(),
  watched: z.enum(['true', 'false']).optional(),
  reason: z.string().regex(/^[a-z_]{3,80}$/).optional(),
  docKind: z.enum(['spn', 'ca', 'amd', 'pp']).optional(),
  attachmentIssues: z.enum(['true', 'false']).optional(),
  manual: z.enum(['true', 'false']).optional(),
  ids: z.string().regex(/^\d+(,\d+){0,499}$/).optional(),
};

const DATE_COLUMNS = { published: 't.PublishDate', closing: 't.NoticeDeadline', created: 't.CreatedAt' };

export function buildTenderFilter(q, userId, { forceStatuses } = {}) {
  const filter = new SqlFilter().add('t.DeletedAt IS NULL');
  let statuses = forceStatuses ?? q.status;
  if (statuses?.includes('validated')) statuses = [...new Set([...statuses.filter((s) => s !== 'validated'), 'valid', 'approved'])];
  if (statuses?.length) {
    filter.add(`t.Status IN (${statuses.map((_, i) => `@st${i}`).join(', ')})`, Object.fromEntries(statuses.map((s, i) => [`st${i}`, s])));
  }
  if (q.q) {
    const numeric = q.q.replace(/^tnd-0*/i, '');
    filter.add(`(t.LocalTitle LIKE @q OR t.NoticeTitle LIKE @q OR t.NoticeNo LIKE @q OR t.OrganizationName LIKE @q
                 OR t.Identifier LIKE @q${/^\d+$/.test(numeric) ? ' OR t.Id = @qId' : ''})`,
    { q: likePattern(q.q), ...(/^\d+$/.test(numeric) ? { qId: { type: sql.BigInt, value: Number(numeric) } } : {}) });
  }
  filter
    .when(q.sourceId, 't.SourceId = @sourceId', { sourceId: q.sourceId })
    .when(q.from, `${DATE_COLUMNS[q.dateField ?? 'published']} >= @from`, { from: q.from })
    .when(q.to, `${DATE_COLUMNS[q.dateField ?? 'published']} < DATEADD(day, 1, @to)`, { to: q.to })
    .when(q.minValue, 't.EstAmount >= @minValue', { minValue: q.minValue })
    .when(q.maxValue, 't.EstAmount <= @maxValue', { maxValue: q.maxValue })
    .when(q.currency, 't.Currency = @currency', { currency: q.currency })
    .when(q.cpv, 'EXISTS (SELECT 1 FROM tender.TenderCpvs c WHERE c.TenderId = t.Id AND c.CpvCode LIKE @cpv)', { cpv: `${q.cpv}%` })
    .when(q.country, 't.PerformanceCountry = @country', { country: q.country })
    .when(q.language, 't.MainLanguage = @language', { language: q.language })
    .when(q.docKind, 't.DocKind = @docKind', { docKind: q.docKind })
    .when(q.reason, `EXISTS (SELECT 1 FROM tender.ValidationIssues i WHERE i.TenderId = t.Id AND i.IsResolved = 0 AND i.Reason = @reason)`,
      { reason: q.reason });
  if (q.assignee === 'me') filter.add('t.AssignedTo = @me', { me: userId });
  else if (q.assignee === 'unassigned') filter.add('t.AssignedTo IS NULL');
  else if (typeof q.assignee === 'number') filter.add('t.AssignedTo = @assignee', { assignee: q.assignee });
  if (q.watched === 'true') filter.add('w.TenderId IS NOT NULL');
  if (q.attachmentIssues === 'true') {
    filter.add(`EXISTS (SELECT 1 FROM tender.Attachments a WHERE a.TenderId = t.Id AND a.Processable = 1
                AND a.Status IN (N'failed', N'blocked', N'archived', N'scanned', N'unreadable', N'no_boq'))`);
  }
  if (q.manual) filter.add('t.IsManual = @manual', { manual: q.manual === 'true' ? 1 : 0 });
  if (q.ids) {
    const ids = q.ids.split(',').map(Number);
    filter.add(`t.Id IN (${ids.map((_, i) => `@id${i}`).join(', ')})`, Object.fromEntries(ids.map((id, i) => [`id${i}`, { type: sql.BigInt, value: id }])));
  }
  filter.params.me ??= userId;
  return filter;
}

export const TENDER_FROM = `
  FROM tender.Tenders t
  LEFT JOIN registry.Sources s ON s.Id = t.SourceId
  LEFT JOIN iam.Users au ON au.Id = t.AssignedTo
  LEFT JOIN workspace.Watchlist w ON w.TenderId = t.Id AND w.UserId = @me`;

export const TENDER_LIST_COLUMNS = `
  t.Id, LEFT(COALESCE(t.NoticeTitle, t.LocalTitle), 500) AS Title, LEFT(t.LocalTitle, 500) AS LocalTitle, t.OrganizationName,
  t.NoticeNo, t.PublishDate, t.NoticeDeadline, t.IsDeadlineAssumed, t.EstAmount, t.Currency, t.Status, t.OpenIssueCount,
  t.SchemaErrorCount, t.ScriptName, t.DocKind, t.MainLanguage, t.PerformanceCountry, t.AttachmentStatus, t.CpvSummary,
  t.AssignedTo, au.FullName AS AssigneeName, t.AssignmentDueAt, t.IsManual, t.IsManuallyEdited, t.CorrigendumPending,
  t.ParentTenderId, t.CreatedAt, t.UpdatedAt, s.Id AS SourceId, s.DisplayName AS SourceName, s.Family,
  CASE WHEN w.TenderId IS NULL THEN 0 ELSE 1 END AS Watched`;

export function toListItem(row) {
  return {
    id: Number(row.Id),
    code: tenderCode(row.Id),
    title: row.Title,
    localTitle: row.LocalTitle,
    organization: row.OrganizationName,
    source: row.SourceId ? { id: row.SourceId, name: row.SourceName, family: row.Family } : null,
    reference: row.NoticeNo,
    publishedAt: row.PublishDate,
    closingAt: row.NoticeDeadline,
    isDeadlineAssumed: Boolean(row.IsDeadlineAssumed),
    estimatedValue: row.EstAmount === null ? null : Number(row.EstAmount),
    currency: row.Currency,
    status: row.Status,
    openIssues: row.OpenIssueCount,
    schemaErrors: row.SchemaErrorCount,
    scriptName: row.ScriptName,
    docKind: row.DocKind,
    language: row.MainLanguage,
    country: row.PerformanceCountry,
    attachmentStatus: row.AttachmentStatus,
    cpvs: row.CpvSummary,
    assignee: row.AssignedTo ? { id: row.AssignedTo, name: row.AssigneeName, dueAt: row.AssignmentDueAt } : null,
    isManual: Boolean(row.IsManual),
    edited: Boolean(row.IsManuallyEdited),
    corrigendumPending: Boolean(row.CorrigendumPending),
    parentId: row.ParentTenderId ? Number(row.ParentTenderId) : null,
    watched: Boolean(row.Watched),
    createdAt: row.CreatedAt,
    updatedAt: row.UpdatedAt,
  };
}
