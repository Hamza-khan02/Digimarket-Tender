import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { routeTable } from '../../core/http/route-builder.js';
import { orderAndPage, paged, pageQuery, requireIfMatch } from '../../core/http/toolkit.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { buildTenderFilter, TENDER_FROM, TENDER_LIST_COLUMNS, TENDER_SORT, tenderFilterShape, toListItem } from '../tenders/tender.queries.js';
import { revalidate } from '../tenders/tenders.service.js';
import * as review from './review.service.js';

const tenderId = z.object({ id: z.coerce.number().int().positive() }).strict();

export function createReviewRouter({ bridge }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/validation', 'Review Queue');

  r.get('/review', {
    summary: 'Review queue with reason facets',
    query: z.object({ ...pageQuery(TENDER_SORT, { sort: 'created' }), ...tenderFilterShape }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = buildTenderFilter(q, req.user.id, { forceStatuses: ['review'] });
    const page = orderAndPage(q, TENDER_SORT, 't.Id');
    const [rows, total, reasons, mine] = await Promise.all([
      db.many(`SELECT ${TENDER_LIST_COLUMNS} ${TENDER_FROM} ${filter.where} ${page.clause}`, { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n ${TENDER_FROM} ${filter.where}`, filter.params),
      db.many(
        `SELECT i.Reason, COUNT(DISTINCT i.TenderId) AS n FROM tender.ValidationIssues i JOIN tender.Tenders t ON t.Id = i.TenderId
          WHERE t.Status = N'review' AND t.DeletedAt IS NULL AND i.IsResolved = 0 AND i.Severity = N'review'
          GROUP BY i.Reason ORDER BY n DESC`),
      db.one(`SELECT COUNT(*) AS n FROM tender.Tenders WHERE Status = N'review' AND DeletedAt IS NULL AND AssignedTo = @me`, { me: req.user.id }),
    ]);
    const ids = rows.map((x) => x.Id);
    const issues = ids.length
      ? await db.many(
        `SELECT TenderId, Field, Reason, Detail FROM tender.ValidationIssues
          WHERE IsResolved = 0 AND Severity = N'review' AND TenderId IN (${ids.map((_, i) => `@t${i}`).join(', ')})`,
        Object.fromEntries(ids.map((id, i) => [`t${i}`, id])))
      : [];
    const byTender = new Map();
    for (const issue of issues) {
      const key = Number(issue.TenderId);
      if (!byTender.has(key)) byTender.set(key, []);
      byTender.get(key).push({ field: issue.Field, reason: issue.Reason, detail: issue.Detail });
    }
    const result = paged(rows.map((row) => ({ ...toListItem(row), issues: byTender.get(Number(row.Id)) ?? [] })), total.n, q);
    result.meta.reasons = reasons.map((x) => ({ reason: x.Reason, count: x.n }));
    result.meta.assignedToMe = mine.n;
    res.json(result);
  });

  r.post('/:id/approve', {
    summary: 'Approve (requires If-Match and zero schema errors)', roles: CAN.operate, params: tenderId,
    body: z.object({ note: z.string().trim().max(1000).optional() }).strict(),
  }, async (req, res) => {
    await review.approve(req, req.valid.params.id, { note: req.valid.body.note, rowVersion: requireIfMatch(req) });
    res.status(204).end();
  });

  r.post('/:id/reject', {
    summary: 'Reject with a reason (requires If-Match)', roles: CAN.operate, params: tenderId,
    body: z.object({ reason: z.string().trim().min(3).max(1000) }).strict(),
  }, async (req, res) => {
    await review.reject(req, req.valid.params.id, { reason: req.valid.body.reason, rowVersion: requireIfMatch(req) });
    res.status(204).end();
  });

  r.post('/:id/revalidate', { summary: 'Revalidate with the engine validator', roles: CAN.operate, params: tenderId, limit: rateLimits.runtime },
    async (req, res) => res.json(await revalidate(req, bridge, req.valid.params.id)));

  r.post('/:id/issues/:issueId/resolve', {
    summary: 'Resolve a business-rule issue with a note', roles: CAN.operate,
    params: z.object({ id: z.coerce.number().int().positive(), issueId: z.coerce.number().int().positive() }).strict(),
    body: z.object({ note: z.string().trim().min(3).max(1000) }).strict(),
  }, async (req, res) => {
    const status = await review.resolveIssue(req, req.valid.params.id, req.valid.params.issueId, req.valid.body.note);
    res.json({ status });
  });

  return router;
}
