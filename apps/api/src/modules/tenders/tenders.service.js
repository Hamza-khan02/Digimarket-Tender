/**
 * Tender workflows: manual corrections (with revision history), revalidation through the
 * engine's own validator, manual creation through the engine's composer, accepting a newer
 * extraction, and lossless notice-text reconstruction for exports.
 */
import { db, sql, withTransaction } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { decompressText } from '../../core/storage.js';
import { derivedStatus, issuesResolvedByEdit, NOTICE_TEXT_PLACEHOLDER, project, sourceFamily } from '../../domain/index.js';
import { audit } from '../audit/audit.service.js';
import * as repo from './tender.repository.js';

const big = (value) => ({ type: sql.BigInt, value });
export const tenderCode = (id) => `TND-${String(id).padStart(6, '0')}`;

/** Never editable through field edits: identity/provenance fields owned by the pipeline. */
export const LOCKED_FIELDS = new Set(['notice_text', 'script_name', 'crawled_at', 'attachments', 'notice_url']);

export async function loadTender(id, dbx = db) {
  const tender = await dbx.one(
    `SELECT t.*, s.Family, s.DisplayName AS SourceName FROM tender.Tenders t
       LEFT JOIN registry.Sources s ON s.Id = t.SourceId WHERE t.Id = @id AND t.DeletedAt IS NULL`,
    { id: big(id) },
  );
  if (!tender) throw problems.notFound('Tender');
  return tender;
}

/** Exactly what the engine wrote into notice_text: raw text + "\n" + attachment text. */
export async function fullNoticeText(tender) {
  if (tender.NoticeTextMode === 'inline') return JSON.parse(tender.RecordJson).notice_text ?? '';
  if (!tender.RawRecordId) return '';
  const raw = await db.one('SELECT NoticeTextZ FROM ingest.RawRecords WHERE Id = @id', { id: big(tender.RawRecordId) });
  const text = decompressText(raw?.NoticeTextZ) ?? '';
  return tender.AttachmentText ? `${text}\n${tender.AttachmentText}` : text;
}

/** Re-inserts notice_text into the stored JSON text without re-serialising the record. */
export function spliceNoticeText(recordJson, noticeText) {
  return recordJson.replace(`"${NOTICE_TEXT_PLACEHOLDER}"`, () => JSON.stringify(noticeText ?? ''));
}

async function validateWithEngine(bridge, tender, record) {
  const inline = tender.NoticeTextMode === 'inline';
  const input = inline
    ? { record }
    : { record: { ...record, notice_text: NOTICE_TEXT_PLACEHOLDER }, notice_text: await fullNoticeText(tender) };
  return bridge.runOnce('validate', { input, timeoutMs: 60_000 });
}

async function lockRowVersion(tx, id, rowVersion) {
  if (!rowVersion) return;
  const row = await tx.one('SELECT Id FROM tender.Tenders WITH (UPDLOCK, ROWLOCK) WHERE Id = @id AND RowVer = @rowVer',
    { id: big(id), rowVer: { type: sql.VarBinary(8), value: rowVersion } });
  if (!row) throw problems.preconditionFailed();
}

async function autoResolveIssues(tx, tenderId, editedFields, userId) {
  const open = await tx.many(
    `SELECT Id, Field, Reason FROM tender.ValidationIssues
      WHERE TenderId = @id AND IsResolved = 0 AND Origin IN (N'rule', N'system', N'manual')`, { id: big(tenderId) });
  const resolved = open.filter((issue) => issuesResolvedByEdit(issue, editedFields));
  for (const issue of resolved) {
    await tx.query(
      `UPDATE tender.ValidationIssues SET IsResolved = 1, ResolvedBy = @userId, ResolvedAt = SYSUTCDATETIME(),
          ResolutionNote = @note, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
      { id: big(issue.Id), userId, note: `Resolved by editing ${[...editedFields].join(', ')}`.slice(0, 1000) },
    );
  }
  return resolved.length;
}

/**
 * Applies field edits (or a full record) as a human correction:
 * engine validation -> auto-resolve issues of edited fields -> schema issues replaced ->
 * status from ReviewPolicy -> one revision per changed field. Optimistic concurrency via RowVer.
 */
export async function applyEdits(req, bridge, tenderId, { fields = {}, record: fullRecord, comment, rowVersion, action = 'edit', evidence }) {
  const tender = await loadTender(tenderId);
  const current = JSON.parse(tender.RecordJson);
  const patch = { ...fields };
  for (const key of LOCKED_FIELDS) delete patch[key];
  const next = fullRecord
    ? { ...fullRecord, notice_text: current.notice_text, script_name: current.script_name, crawled_at: current.crawled_at }
    : { ...current, ...patch };
  const changed = Object.keys({ ...current, ...next }).filter((k) => JSON.stringify(current[k]) !== JSON.stringify(next[k]));
  if (!changed.length) return { changed: [], unchanged: true };

  const result = await validateWithEngine(bridge, tender, next);
  const canonical = JSON.parse(result.record_json);
  const projection = project(canonical);
  const edited = new Set(changed);

  const outcome = await withTransaction(async (tx) => {
    await lockRowVersion(tx, tenderId, rowVersion);
    const autoResolved = await autoResolveIssues(tx, tenderId, edited, req.user.id);
    await repo.replaceSchemaIssues(tx, tenderId, result.errors);
    const counters = await repo.refreshIssueCounters(tx, tenderId);
    const status = derivedStatus(counters);
    const newRowVersion = await repo.updateEditedRecord(tx, tenderId, null, projection, { recordJson: result.record_json, status });
    await repo.replaceCpvs(tx, tenderId, projection.cpvs);
    for (const key of changed) {
      await repo.addRevision(tx, { tenderId, action, fieldPath: key, oldValue: current[key] ?? null, newValue: canonical[key] ?? null,
        comment, evidence, userId: req.user.id });
    }
    return { status, counters, autoResolved, newRowVersion };
  });
  await audit(req, `tender.${action}`, { entityType: 'tender', entityId: tenderId, details: { fields: changed, status: outcome.status } });
  return { changed, status: outcome.status, schemaErrors: result.errors, identifierSuggestion: result.identifier_suggestion,
    autoResolved: outcome.autoResolved, rowVersion: outcome.newRowVersion, ...outcome.counters };
}

export async function revalidate(req, bridge, tenderId) {
  const tender = await loadTender(tenderId);
  const result = await validateWithEngine(bridge, tender, JSON.parse(tender.RecordJson));
  const outcome = await withTransaction(async (tx) => {
    await repo.replaceSchemaIssues(tx, tenderId, result.errors);
    const counters = await repo.refreshIssueCounters(tx, tenderId);
    const keepDecision = ['approved', 'rejected'].includes(tender.Status) && counters.schemaErrors === 0;
    const status = keepDecision ? tender.Status : derivedStatus(counters);
    await tx.query('UPDATE tender.Tenders SET Status = @status, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id', { status, id: big(tenderId) });
    await repo.addRevision(tx, { tenderId, action: 'revalidate', comment: `${result.errors.length} schema error(s)`, userId: req.user.id });
    return { status, ...counters };
  });
  return { ...outcome, schemaErrors: result.errors, identifierSuggestion: result.identifier_suggestion };
}

/** Builds a tender exactly like the pipeline would (engine composer), for manual entry. */
export async function createManualTender(req, bridge, { scriptName, noticeText, fields, evidence, comment }) {
  const composed = await bridge.runOnce('compose', { input: { script_name: scriptName, notice_text: noticeText, fields }, timeoutMs: 60_000 });
  const recordJson = spliceNoticeText(composed.record_json, composed.notice_text);
  const record = JSON.parse(recordJson);
  const projection = project(record);
  const family = sourceFamily(scriptName);
  const source = await db.one('SELECT Id FROM registry.Sources WHERE Family = @family', { family });
  const reviewFlags = composed.flags.filter((f) => f.severity === 'review');
  const status = composed.errors.length || reviewFlags.length ? 'review' : 'valid';
  const tenderId = await withTransaction(async (tx) => {
    const id = await repo.insertTender(tx, projection, {
      sourceId: source?.Id ?? null, status, recordJson, noticeTextMode: 'inline', isManual: true,
    });
    await repo.replaceEngineIssues(tx, id, null, [...composed.errors, ...reviewFlags], composed.flags.filter((f) => f.severity !== 'review'));
    await repo.replaceCpvs(tx, id, projection.cpvs);
    await repo.refreshIssueCounters(tx, id);
    await repo.addRevision(tx, { tenderId: id, action: 'create', comment: comment ?? 'Created manually', evidence, userId: req.user.id });
    return id;
  });
  await audit(req, 'tender.created', { entityType: 'tender', entityId: tenderId, details: { scriptName, manual: true } });
  return { id: tenderId, status, errors: composed.errors, unknownFields: composed.unknown_fields };
}

/** A reviewer accepts a newer extraction that was kept aside because they had edited the tender. */
export async function acceptResult(req, tenderId, resultId, rowVersion) {
  const resultRow = await db.one(
    `SELECT * FROM pipeline.ExtractionResults WHERE Id = @resultId AND TenderId = @tenderId AND RecordJson IS NOT NULL`,
    { resultId: big(resultId), tenderId: big(tenderId) },
  );
  if (!resultRow) throw problems.notFound('Extraction result');
  const record = JSON.parse(resultRow.RecordJson);
  const projection = project(record);
  await withTransaction(async (tx) => {
    await lockRowVersion(tx, tenderId, rowVersion);
    await tx.query(
      `UPDATE tender.Tenders SET RecordJson = @recordJson, NoticeTextMode = @mode, AttachmentText = @attText,
          AttachmentStatus = @attStatus, LatestResultId = @resultId, IsManuallyEdited = 0, RawRecordId = @rawId,
          EngineFingerprint = @fp, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
      { recordJson: { type: sql.NVarChar(sql.MAX), value: resultRow.RecordJson }, mode: resultRow.NoticeTextMode ?? 'reconstruct',
        attText: { type: sql.NVarChar(sql.MAX), value: resultRow.AttachmentText }, attStatus: resultRow.AttachmentStatus,
        resultId: big(resultId), rawId: big(resultRow.RawRecordId), fp: resultRow.EngineFingerprint, id: big(tenderId) },
    );
    await repo.updateEditedRecord(tx, tenderId, null, projection, { recordJson: resultRow.RecordJson, status: resultRow.Outcome, isManuallyEdited: false });
    await tx.query(
      `UPDATE tender.ValidationIssues SET IsResolved = 1, ResolvedBy = @userId, ResolvedAt = SYSUTCDATETIME(),
          ResolutionNote = N'New extraction accepted' WHERE TenderId = @id AND IsResolved = 0 AND Reason = N'source_changed_after_manual_review'`,
      { id: big(tenderId), userId: req.user.id },
    );
    await repo.replaceEngineIssues(tx, tenderId, resultId, JSON.parse(resultRow.ReviewReasonsJson ?? '[]'), JSON.parse(resultRow.NotesJson ?? '[]'));
    await repo.replaceCpvs(tx, tenderId, projection.cpvs);
    await repo.refreshIssueCounters(tx, tenderId);
    await repo.addRevision(tx, { tenderId, action: 'source_update', comment: `Accepted extraction result #${resultId}`, userId: req.user.id });
  });
  await audit(req, 'tender.result_accepted', { entityType: 'tender', entityId: tenderId, details: { resultId } });
}
