/** Human-in-the-loop decisions: approve, reject, resolve issues, assign, reprocess. */
import { db, sql, withTransaction } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { ROLE_IDS } from '../../core/security/roles.js';
import { canApprove, canReject, derivedStatus } from '../../domain/index.js';
import { createRun } from '../../orchestration/extraction-orchestrator.js';
import { audit } from '../audit/audit.service.js';
import { notifyUser } from '../notifications/notifications.service.js';
import * as repo from '../tenders/tender.repository.js';
import { tenderCode } from '../tenders/tenders.service.js';

const big = (value) => ({ type: sql.BigInt, value });

async function lockForDecision(tx, tenderId, rowVersion) {
  const tender = await tx.one(
    `SELECT Id, Status, SchemaErrorCount, OpenIssueCount FROM tender.Tenders WITH (UPDLOCK, ROWLOCK)
      WHERE Id = @id AND DeletedAt IS NULL AND (@rowVer IS NULL OR RowVer = @rowVer)`,
    { id: big(tenderId), rowVer: { type: sql.VarBinary(8), value: rowVersion ?? null } },
  );
  if (!tender) {
    const exists = await tx.one('SELECT 1 AS ok FROM tender.Tenders WHERE Id = @id AND DeletedAt IS NULL', { id: big(tenderId) });
    throw exists ? problems.preconditionFailed() : problems.notFound('Tender');
  }
  return tender;
}

export async function approveInTx(tx, user, tenderId, { note, rowVersion }) {
  const tender = await lockForDecision(tx, tenderId, rowVersion);
  const check = canApprove({ status: tender.Status, schemaErrors: tender.SchemaErrorCount });
  if (!check.ok) throw problems.unprocessable(check.detail, check.code);
  await tx.query(
    `UPDATE tender.ValidationIssues SET IsResolved = 1, ResolvedBy = @userId, ResolvedAt = SYSUTCDATETIME(),
        ResolutionNote = N'Accepted on approval', UpdatedAt = SYSUTCDATETIME()
      WHERE TenderId = @id AND IsResolved = 0 AND Severity = N'review'`,
    { id: big(tenderId), userId: user.id },
  );
  await tx.query(
    `UPDATE tender.Tenders SET Status = N'approved', ReviewedBy = @userId, ReviewedAt = SYSUTCDATETIME(), DecisionNote = @note,
        OpenIssueCount = 0, CorrigendumPending = 0, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
    { id: big(tenderId), userId: user.id, note: note ?? null },
  );
  await repo.addRevision(tx, { tenderId, action: 'approve', comment: note, userId: user.id });
}

export async function rejectInTx(tx, user, tenderId, { reason, rowVersion }) {
  const tender = await lockForDecision(tx, tenderId, rowVersion);
  const check = canReject({ status: tender.Status, reason });
  if (!check.ok) throw problems.unprocessable(check.detail, check.code);
  await tx.query(
    `UPDATE tender.Tenders SET Status = N'rejected', ReviewedBy = @userId, ReviewedAt = SYSUTCDATETIME(), DecisionNote = @reason,
        UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
    { id: big(tenderId), userId: user.id, reason },
  );
  await repo.addRevision(tx, { tenderId, action: 'reject', comment: reason, userId: user.id });
}

export async function approve(req, tenderId, options) {
  await withTransaction((tx) => approveInTx(tx, req.user, tenderId, options));
  await audit(req, 'tender.approved', { entityType: 'tender', entityId: tenderId });
}

export async function reject(req, tenderId, options) {
  await withTransaction((tx) => rejectInTx(tx, req.user, tenderId, options));
  await audit(req, 'tender.rejected', { entityType: 'tender', entityId: tenderId, details: { reason: options.reason } });
}

export async function resolveIssue(req, tenderId, issueId, note) {
  const status = await withTransaction(async (tx) => {
    const updated = await tx.query(
      `UPDATE tender.ValidationIssues SET IsResolved = 1, ResolvedBy = @userId, ResolvedAt = SYSUTCDATETIME(),
          ResolutionNote = @note, UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @issueId AND TenderId = @tenderId AND IsResolved = 0 AND Origin <> N'schema'`,
      { issueId: big(issueId), tenderId: big(tenderId), userId: req.user.id, note },
    );
    if (!updated.rowsAffected[0]) {
      throw problems.unprocessable('The issue is already resolved, does not exist, or is a schema error (fix the field and revalidate).', 'ISSUE_NOT_RESOLVABLE');
    }
    const counters = await repo.refreshIssueCounters(tx, tenderId);
    const current = await tx.one('SELECT Status FROM tender.Tenders WHERE Id = @id', { id: big(tenderId) });
    const next = current.Status === 'review' ? derivedStatus(counters) : current.Status;
    await tx.query('UPDATE tender.Tenders SET Status = @status, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id', { status: next, id: big(tenderId) });
    await repo.addRevision(tx, { tenderId, action: 'resolve_issue', fieldPath: `issue:${issueId}`, comment: note, userId: req.user.id });
    return next;
  });
  await audit(req, 'tender.issue_resolved', { entityType: 'tender', entityId: tenderId, details: { issueId } });
  return status;
}

export async function assertAssignable(userId) {
  if (userId === null) return null;
  const user = await db.one('SELECT Id, FullName, RoleId, IsActive FROM iam.Users WHERE Id = @id', { id: userId });
  if (!user || !user.IsActive || ![ROLE_IDS.Admin, ROLE_IDS.Reviewer].includes(user.RoleId)) {
    throw problems.unprocessable('Assign to an active reviewer or administrator.', 'INVALID_ASSIGNEE');
  }
  return user;
}

export async function assignInTx(tx, actor, tenderId, { userId, dueAt }) {
  const result = await tx.query(
    `UPDATE tender.Tenders SET AssignedTo = @userId, AssignedAt = CASE WHEN @userId IS NULL THEN NULL ELSE SYSUTCDATETIME() END,
        AssignmentDueAt = @dueAt, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id AND DeletedAt IS NULL`,
    { id: big(tenderId), userId, dueAt: dueAt ?? null },
  );
  if (!result.rowsAffected[0]) throw problems.notFound('Tender');
  await repo.addRevision(tx, { tenderId, action: 'assign', newValue: { userId, dueAt: dueAt ?? null }, userId: actor.id });
}

export async function notifyAssignment(actor, assignee, tenderIds) {
  if (!assignee || assignee.Id === actor.id) return;
  const title = tenderIds.length === 1 ? `${tenderCode(tenderIds[0])} was assigned to you` : `${tenderIds.length} tenders were assigned to you`;
  await notifyUser(assignee.Id, { type: 'tender.assigned', title, message: `By ${actor.fullName}`,
    link: tenderIds.length === 1 ? `/tenders/${tenderIds[0]}` : '/review?assignee=me' });
}

/** Queues one reprocess run for the given tenders (manual tenders cannot be reprocessed). */
export async function queueReprocess(req, orchestrator, tenderIds, { refresh = false } = {}) {
  if (!tenderIds.length) throw problems.badRequest('Select at least one tender.', 'NOTHING_SELECTED');
  const params = Object.fromEntries(tenderIds.map((id, i) => [`t${i}`, big(id)]));
  const list = tenderIds.map((_, i) => `@t${i}`).join(', ');
  const rows = await db.many(
    `SELECT Id, RawRecordId, IsManual FROM tender.Tenders WHERE Id IN (${list}) AND DeletedAt IS NULL`, params);
  const eligible = rows.filter((r) => r.RawRecordId && !r.IsManual);
  if (!eligible.length) throw problems.unprocessable('None of the selected tenders came from an extraction run.', 'NOT_REPROCESSABLE');
  let refreshUrls = [];
  if (refresh) {
    refreshUrls = (await db.many(
      `SELECT Url FROM tender.Attachments WHERE Processable = 1 AND TenderId IN (${eligible.map((_, i) => `@e${i}`).join(', ')})`,
      Object.fromEntries(eligible.map((r, i) => [`e${i}`, big(r.Id)])),
    )).map((r) => r.Url);
  }
  const run = await createRun({ runType: 'reprocess', rawRecordIds: eligible.map((r) => r.RawRecordId),
    options: { force: true, refreshUrls, reason: 'manual' }, userId: req.user.id });
  orchestrator.wake();
  await audit(req, 'tender.reprocess_queued', { entityType: 'run', entityId: run.id, details: { tenders: eligible.map((r) => r.Id), refresh } });
  return { runId: run.id, queued: eligible.map((r) => Number(r.Id)), skipped: rows.filter((r) => !eligible.includes(r)).map((r) => Number(r.Id)) };
}
