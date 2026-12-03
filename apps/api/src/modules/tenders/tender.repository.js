/**
 * Tender aggregate persistence (tender.* tables). Every function takes a query executor
 * (`db` or a transaction from `withTransaction`) so callers decide the unit of work.
 */
import { createHash } from 'node:crypto';
import { sql } from '../../core/db/database.js';
import { attachmentRole, attachmentStatus } from '../../domain/index.js';

const PROJECTED_COLUMNS = {
  scriptName: ['ScriptName', sql.NVarChar(64)],
  docKind: ['DocKind', sql.NVarChar(8)],
  identifier: ['Identifier', sql.NVarChar(4000)],
  noticeNo: ['NoticeNo', sql.NVarChar(500)],
  localTitle: ['LocalTitle', sql.NVarChar(4000)],
  noticeTitle: ['NoticeTitle', sql.NVarChar(sql.MAX)],
  organizationName: ['OrganizationName', sql.NVarChar(1000)],
  performanceCountry: ['PerformanceCountry', sql.Char(2)],
  mainLanguage: ['MainLanguage', sql.NVarChar(8)],
  publishDate: ['PublishDate', sql.DateTime2(0)],
  noticeDeadline: ['NoticeDeadline', sql.DateTime2(0)],
  isDeadlineAssumed: ['IsDeadlineAssumed', sql.Bit],
  estAmount: ['EstAmount', sql.Decimal(19, 2)],
  currency: ['Currency', sql.Char(3)],
  earnestMoneyDeposit: ['EarnestMoneyDeposit', sql.NVarChar(500)],
  contractDuration: ['ContractDuration', sql.NVarChar(500)],
  noticeType: ['NoticeType', sql.TinyInt],
  noticeContractType: ['NoticeContractType', sql.NVarChar(32)],
  noticeUrl: ['NoticeUrl', sql.NVarChar(2000)],
  cpvSummary: ['CpvSummary', sql.NVarChar(400)],
};

export const sha256Key = (text) => (text ? createHash('sha256').update(text, 'utf8').digest() : null);
export const sha1Hex = (text) => createHash('sha1').update(text, 'utf8').digest('hex');

function projectionParams(projection) {
  const params = {};
  for (const [key, [, type]] of Object.entries(PROJECTED_COLUMNS)) params[`p_${key}`] = { type, value: projection[key] ?? null };
  return params;
}

const setList = () => Object.entries(PROJECTED_COLUMNS).map(([key, [column]]) => `${column} = @p_${key}`).join(', ');

/** Inserts many rows with one statement per chunk (SQL Server allows 2100 parameters). */
export async function insertMany(tx, table, columns, rows) {
  if (!rows.length) return;
  const perRow = columns.length;
  const chunk = Math.max(1, Math.floor(2000 / perRow));
  for (let start = 0; start < rows.length; start += chunk) {
    const slice = rows.slice(start, start + chunk);
    const params = {};
    const values = slice.map((row, r) =>
      `(${columns.map((column, c) => {
        const name = `v${r}_${c}`;
        params[name] = row[column];
        return `@${name}`;
      }).join(', ')})`);
    await tx.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}`, params);
  }
}

export async function lockByDedupHash(tx, hash) {
  return tx.one(
    `SELECT Id, ContentHash, Status, IsManuallyEdited, DeletedAt, EngineFingerprint, ParentTenderId
       FROM tender.Tenders WITH (UPDLOCK, HOLDLOCK) WHERE DedupKeyHash = @hash`,
    { hash: { type: sql.Binary(32), value: hash } },
  );
}

export async function insertTender(tx, projection, extra) {
  const columns = Object.values(PROJECTED_COLUMNS).map(([column]) => column);
  const row = await tx.one(
    `INSERT INTO tender.Tenders (${columns.join(', ')}, DedupKey, DedupKeyHash, SourceId, ContentHash, RawRecordId,
        Status, RecordJson, NoticeTextMode, AttachmentText, AttachmentStatus, LatestResultId, EngineFingerprint, IsManual)
     OUTPUT inserted.Id
     VALUES (${Object.keys(PROJECTED_COLUMNS).map((k) => `@p_${k}`).join(', ')}, @dedupKey, @dedupHash, @sourceId, @contentHash,
        @rawRecordId, @status, @recordJson, @noticeTextMode, @attachmentText, @attachmentStatus, @resultId, @fingerprint, @isManual)`,
    {
      ...projectionParams(projection),
      dedupKey: extra.dedupKey ?? null,
      dedupHash: { type: sql.Binary(32), value: extra.dedupKey ? sha256Key(extra.dedupKey) : null },
      sourceId: extra.sourceId ?? null,
      contentHash: extra.contentHash ?? null,
      rawRecordId: { type: sql.BigInt, value: extra.rawRecordId ?? null },
      status: extra.status,
      recordJson: { type: sql.NVarChar(sql.MAX), value: extra.recordJson },
      noticeTextMode: extra.noticeTextMode ?? 'reconstruct',
      attachmentText: { type: sql.NVarChar(sql.MAX), value: extra.attachmentText || null },
      attachmentStatus: extra.attachmentStatus ?? null,
      resultId: { type: sql.BigInt, value: extra.resultId ?? null },
      fingerprint: extra.engineFingerprint ?? null,
      isManual: extra.isManual ? 1 : 0,
    },
  );
  return row.Id;
}

/** Overwrites the extracted content of an existing tender (machine data, no human edits). */
export async function updateFromExtraction(tx, id, projection, extra) {
  await tx.query(
    `UPDATE tender.Tenders SET ${setList()}, ContentHash = @contentHash, RawRecordId = @rawRecordId, Status = @status,
        RecordJson = @recordJson, NoticeTextMode = @noticeTextMode, AttachmentText = @attachmentText,
        AttachmentStatus = @attachmentStatus, LatestResultId = @resultId, EngineFingerprint = @fingerprint,
        SourceId = COALESCE(@sourceId, SourceId), DeletedAt = NULL, DeletedBy = NULL,
        ReviewedBy = NULL, ReviewedAt = NULL, DecisionNote = NULL, UpdatedAt = SYSUTCDATETIME()
      WHERE Id = @id`,
    {
      ...projectionParams(projection),
      id: { type: sql.BigInt, value: id },
      contentHash: extra.contentHash,
      rawRecordId: { type: sql.BigInt, value: extra.rawRecordId },
      status: extra.status,
      recordJson: { type: sql.NVarChar(sql.MAX), value: extra.recordJson },
      noticeTextMode: extra.noticeTextMode ?? 'reconstruct',
      attachmentText: { type: sql.NVarChar(sql.MAX), value: extra.attachmentText || null },
      attachmentStatus: extra.attachmentStatus ?? null,
      resultId: { type: sql.BigInt, value: extra.resultId },
      fingerprint: extra.engineFingerprint ?? null,
      sourceId: extra.sourceId ?? null,
    },
  );
}

/** Applies an edited record (manual correction or composed record). Optimistic: RowVer must match. */
export async function updateEditedRecord(tx, id, rowVersion, projection, { recordJson, status, isManuallyEdited = true }) {
  const result = await tx.query(
    `UPDATE tender.Tenders SET ${setList()}, RecordJson = @recordJson, Status = @status,
        IsManuallyEdited = CASE WHEN @edited = 1 THEN 1 ELSE IsManuallyEdited END,
        ReviewedBy = NULL, ReviewedAt = NULL, DecisionNote = NULL, UpdatedAt = SYSUTCDATETIME()
      OUTPUT inserted.RowVer
      WHERE Id = @id AND (@rowVer IS NULL OR RowVer = @rowVer)`,
    {
      ...projectionParams(projection),
      id: { type: sql.BigInt, value: id },
      rowVer: { type: sql.VarBinary(8), value: rowVersion ?? null },
      recordJson: { type: sql.NVarChar(sql.MAX), value: recordJson },
      status,
      edited: isManuallyEdited ? 1 : 0,
    },
  );
  return result.recordset?.[0]?.RowVer ?? null;
}

export async function replaceCpvs(tx, tenderId, codes) {
  await tx.query('DELETE FROM tender.TenderCpvs WHERE TenderId = @id', { id: { type: sql.BigInt, value: tenderId } });
  await insertMany(tx, 'tender.TenderCpvs', ['TenderId', 'CpvCode'], codes.map((code) => ({ TenderId: tenderId, CpvCode: code })));
}

const issueRows = (tenderId, resultId, items, severity) =>
  items.map((item) => ({
    TenderId: tenderId,
    ResultId: resultId,
    Field: String(item.field ?? '*').slice(0, 128),
    Path: item.path ? String(item.path).slice(0, 400) : null,
    Reason: String(item.reason ?? 'unknown').slice(0, 80),
    Detail: item.detail ? String(item.detail).slice(0, 2000) : null,
    Severity: severity,
    Origin: item.reason === 'schema_violation' ? 'schema' : item.origin ?? 'rule',
  }));

const ISSUE_COLUMNS = ['TenderId', 'ResultId', 'Field', 'Path', 'Reason', 'Detail', 'Severity', 'Origin'];

/** Replaces open engine-generated issues with the latest extraction's reasons and notes. */
export async function replaceEngineIssues(tx, tenderId, resultId, reviewReasons = [], notes = []) {
  await tx.query(
    `DELETE FROM tender.ValidationIssues WHERE TenderId = @id AND IsResolved = 0 AND Origin IN (N'schema', N'rule')`,
    { id: { type: sql.BigInt, value: tenderId } },
  );
  await insertMany(tx, 'tender.ValidationIssues', ISSUE_COLUMNS, [
    ...issueRows(tenderId, resultId, reviewReasons, 'review'),
    ...issueRows(tenderId, resultId, notes, 'info'),
  ]);
}

/** After revalidation: schema issues are replaced, rule issues are kept. */
export async function replaceSchemaIssues(tx, tenderId, errors) {
  await tx.query(`DELETE FROM tender.ValidationIssues WHERE TenderId = @id AND IsResolved = 0 AND Origin = N'schema'`,
    { id: { type: sql.BigInt, value: tenderId } });
  await insertMany(tx, 'tender.ValidationIssues', ISSUE_COLUMNS, issueRows(tenderId, null, errors, 'review'));
}

export async function addIssue(tx, tenderId, { field = '*', reason, detail, severity = 'review', origin = 'system' }) {
  await insertMany(tx, 'tender.ValidationIssues', ISSUE_COLUMNS,
    issueRows(tenderId, null, [{ field, reason, detail, origin }], severity));
}

/** Recomputes OpenIssueCount / SchemaErrorCount and returns them. */
export async function refreshIssueCounters(tx, tenderId) {
  const row = await tx.one(
    `DECLARE @schema INT = (SELECT COUNT(*) FROM tender.ValidationIssues
                             WHERE TenderId = @id AND IsResolved = 0 AND Severity = N'review' AND Origin = N'schema');
     DECLARE @open INT = (SELECT COUNT(*) FROM tender.ValidationIssues
                           WHERE TenderId = @id AND IsResolved = 0 AND Severity = N'review');
     UPDATE tender.Tenders SET SchemaErrorCount = @schema, OpenIssueCount = @open WHERE Id = @id;
     SELECT @schema AS schemaErrors, @open AS openReviewIssues;`,
    { id: { type: sql.BigInt, value: tenderId } },
  );
  return { schemaErrors: row.schemaErrors, openReviewIssues: row.openReviewIssues };
}

export async function addRevision(tx, { tenderId, action, fieldPath = null, oldValue, newValue, comment = null, evidence = null, userId = null }) {
  await tx.query(
    `INSERT INTO tender.Revisions (TenderId, Action, FieldPath, OldValueJson, NewValueJson, Comment, EvidenceJson, RevisedBy)
     VALUES (@tenderId, @action, @fieldPath, @oldValue, @newValue, @comment, @evidence, @userId)`,
    {
      tenderId: { type: sql.BigInt, value: tenderId },
      action,
      fieldPath,
      oldValue: { type: sql.NVarChar(sql.MAX), value: oldValue === undefined ? null : JSON.stringify(oldValue) },
      newValue: { type: sql.NVarChar(sql.MAX), value: newValue === undefined ? null : JSON.stringify(newValue) },
      comment: comment ? String(comment).slice(0, 2000) : null,
      evidence: { type: sql.NVarChar(sql.MAX), value: evidence ? JSON.stringify(evidence) : null },
      userId,
    },
  );
}

/**
 * Upserts the tender's attachment rows from the record's input attachments and the run's
 * per-URL fetch telemetry. Attachments are bound by TenderId - never by file name.
 */
export async function upsertAttachments(tx, { tenderId, family, kind, record, fetches = [], engineAttachment, ocrText }) {
  const list = Array.isArray(record.attachments) ? record.attachments : [];
  const byUrl = new Map(fetches.map((f) => [f.url, f]));
  const seen = new Set();
  for (const attachment of list) {
    const url = String(attachment.external_url ?? '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const role = attachmentRole(family, kind, attachment, record.notice_url);
    const processable = role !== 'other';
    const fetch = byUrl.get(url);
    const { status, detail } = attachmentStatus({ processable, fetch, engineAttachment });
    await tx.query(
      `MERGE tender.Attachments WITH (HOLDLOCK) AS t
       USING (SELECT @tenderId AS TenderId, @urlHash AS UrlHash) AS s ON t.TenderId = s.TenderId AND t.UrlHash = s.UrlHash
       WHEN MATCHED THEN UPDATE SET Url = @url, FileName = @fileName, FileDescription = @fileDescription, FileType = @fileType,
            Role = @role, Processable = @processable, Status = @status, Detail = @detail, Source = COALESCE(@source, t.Source),
            Attempts = t.Attempts + @attempt, LastAttemptAt = CASE WHEN @attempt = 1 THEN SYSUTCDATETIME() ELSE t.LastAttemptAt END,
            SizeBytes = COALESCE(@size, t.SizeBytes), Sha256 = COALESCE(@sha256, t.Sha256), CacheFile = COALESCE(@cacheFile, t.CacheFile),
            OcrText = COALESCE(@ocrText, t.OcrText), UpdatedAt = SYSUTCDATETIME()
       WHEN NOT MATCHED THEN INSERT (TenderId, Url, UrlHash, FileName, FileDescription, FileType, Role, Processable, Status, Detail,
            Source, Attempts, LastAttemptAt, SizeBytes, Sha256, CacheFile, OcrText)
            VALUES (@tenderId, @url, @urlHash, @fileName, @fileDescription, @fileType, @role, @processable, @status, @detail,
            @source, @attempt, CASE WHEN @attempt = 1 THEN SYSUTCDATETIME() END, @size, @sha256, @cacheFile, @ocrText);`,
      {
        tenderId: { type: sql.BigInt, value: tenderId },
        url: url.slice(0, 2000),
        urlHash: sha1Hex(url),
        fileName: attachment.file_name ? String(attachment.file_name).slice(0, 400) : null,
        fileDescription: attachment.file_description ? String(attachment.file_description).slice(0, 400) : null,
        fileType: attachment.file_type ? String(attachment.file_type).slice(0, 32) : null,
        role,
        processable: processable ? 1 : 0,
        status,
        detail: detail ? String(detail).slice(0, 1000) : null,
        source: fetch?.source ?? null,
        attempt: fetch ? 1 : 0,
        size: { type: sql.BigInt, value: fetch?.size ?? null },
        sha256: fetch?.sha256 ?? null,
        cacheFile: fetch?.cache_file ?? null,
        ocrText: { type: sql.NVarChar(sql.MAX), value: role === 'nit_pdf' && ocrText ? ocrText : null },
      },
    );
  }
}

export async function getTender(dbx, id) {
  return dbx.one(
    `SELECT t.*, s.Family, s.DisplayName AS SourceName FROM tender.Tenders t
       LEFT JOIN registry.Sources s ON s.Id = t.SourceId
      WHERE t.Id = @id AND t.DeletedAt IS NULL`,
    { id: { type: sql.BigInt, value: id } },
  );
}
