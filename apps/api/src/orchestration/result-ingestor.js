/**
 * ResultIngestor - persists runtime `record` events in batches (25 records or 2 s per
 * transaction) and applies PRISM's upsert semantics:
 *
 * * new dedup key                    -> insert tender
 * * known key, machine-owned tender  -> overwrite with the new extraction
 * * known key, human-touched tender  -> keep the human's version, store the new result,
 *                                       move to review with `source_changed_after_manual_review`
 * * `duplicate` / `unchanged` / `failed` -> ledger only (raw record + run item)
 *
 * The record JSON produced by Python is stored byte-for-byte (never re-stringified).
 */
import { sql, withTransaction } from '../core/db/database.js';
import { logger } from '../core/logging/logger.js';
import { isHumanTouched, project } from '../domain/index.js';
import * as repo from '../modules/tenders/tender.repository.js';

const BATCH_SIZE = 25;
const BATCH_MS = 2_000;
const big = (value) => ({ type: sql.BigInt, value });

export class ResultIngestor {
  constructor({ runId, rawIndex, sources, onFlushed = () => {} }) {
    this.runId = runId;
    this.rawIndex = rawIndex; // `${documentId}:${index}` -> RawRecordId
    this.sources = sources; // family -> SourceId
    this.onFlushed = onFlushed;
    this.buffer = [];
    this.timer = null;
    this.chain = Promise.resolve();
    this.linkedParents = new Set();
    this.error = null;
  }

  push(event) {
    this.buffer.push(event);
    if (this.buffer.length >= BATCH_SIZE) return this.flush();
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), BATCH_MS);
    return undefined;
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const batch = this.buffer.splice(0);
    if (!batch.length) return this.chain;
    this.chain = this.chain.then(() => this.#persist(batch)).catch((err) => {
      this.error = err;
      logger.error({ err, runId: this.runId }, 'result batch failed');
    });
    return this.chain;
  }

  async #persist(batch) {
    const counts = { valid: 0, review: 0, failed: 0, duplicate: 0, unchanged: 0 };
    await withTransaction(async (tx) => {
      for (const event of batch) {
        const rawRecordId = this.rawIndex.get(`${event.document_id}:${event.index}`);
        if (!rawRecordId) {
          logger.warn({ runId: this.runId, file: event.file, index: event.index }, 'event for unknown raw record');
          continue;
        }
        counts[event.outcome] = (counts[event.outcome] ?? 0) + 1;
        if (event.outcome === 'valid' || event.outcome === 'review') {
          await this.#applyExtraction(tx, rawRecordId, event);
        } else {
          await this.#applyLedgerOnly(tx, rawRecordId, event);
        }
      }
      const processed = Object.values(counts).reduce((a, b) => a + b, 0);
      const row = await tx.one(
        `UPDATE pipeline.Runs SET ValidRecords += @valid, ReviewRecords += @review, FailedRecords += @failed,
            DuplicateRecords += @duplicate, UnchangedRecords += @unchanged,
            PendingRecords = CASE WHEN PendingRecords >= @processed THEN PendingRecords - @processed ELSE 0 END,
            HeartbeatAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
         OUTPUT inserted.TotalRecords, inserted.ValidRecords, inserted.ReviewRecords, inserted.FailedRecords,
                inserted.DuplicateRecords, inserted.UnchangedRecords, inserted.PendingRecords
         WHERE Id = @runId`,
        { ...counts, processed, runId: this.runId },
      );
      this.lastCounters = row;
    });
    this.onFlushed(this.lastCounters);
  }

  async #updateLedger(tx, rawRecordId, event, { tenderId = null } = {}) {
    await tx.query(
      `UPDATE ingest.RawRecords SET ProcessingStatus = @outcome, DedupKey = @dedupKey, DedupKeyHash = @dedupHash,
          ContentHash = @contentHash, TenderId = COALESCE(@tenderId, TenderId), LastRunId = @runId,
          ErrorMessage = @error, UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @rawId;
       UPDATE pipeline.RunItems SET Outcome = @outcome, ErrorMessage = @error, DurationMs = @duration, UpdatedAt = SYSUTCDATETIME()
        WHERE RunId = @runId AND RawRecordId = @rawId;`,
      {
        outcome: event.outcome,
        dedupKey: event.dedup_key ? String(event.dedup_key).slice(0, 2200) : null,
        dedupHash: { type: sql.Binary(32), value: repo.sha256Key(event.dedup_key) },
        contentHash: event.content_hash ?? null,
        tenderId: big(tenderId),
        runId: this.runId,
        error: event.error ? String(event.error).slice(0, 2000) : null,
        duration: event.duration_ms ?? null,
        rawId: big(rawRecordId),
      },
    );
  }

  async #applyLedgerOnly(tx, rawRecordId, event) {
    await this.#updateLedger(tx, rawRecordId, event, { tenderId: event.outcome === 'unchanged' ? event.tender_id ?? null : null });
  }

  async #applyExtraction(tx, rawRecordId, event) {
    const record = JSON.parse(event.record_json);
    const projection = project(record);
    const sourceId = this.sources.get(event.family) ?? null;
    const result = await tx.one(
      `INSERT INTO pipeline.ExtractionResults (RunId, RawRecordId, Outcome, AttachmentStatus, AttachmentDetail, AttachmentText,
          OcrText, RecordJson, NoticeTextMode, ReviewReasonsJson, NotesJson, FetchesJson, DurationMs, EngineFingerprint)
       OUTPUT inserted.Id
       VALUES (@runId, @rawId, @outcome, @attStatus, @attDetail, @attText, @ocr, @recordJson, @mode, @reasons, @notes, @fetches,
          @duration, @fingerprint)`,
      {
        runId: this.runId,
        rawId: big(rawRecordId),
        outcome: event.outcome,
        attStatus: event.attachment?.status ?? null,
        attDetail: event.attachment?.detail ? String(event.attachment.detail).slice(0, 1000) : null,
        attText: { type: sql.NVarChar(sql.MAX), value: event.attachment_text || null },
        ocr: { type: sql.NVarChar(sql.MAX), value: event.ocr_text || null },
        recordJson: { type: sql.NVarChar(sql.MAX), value: event.record_json },
        mode: event.notice_text_mode ?? 'reconstruct',
        reasons: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(event.review_reasons ?? []) },
        notes: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(event.notes ?? []) },
        fetches: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(event.fetches ?? []) },
        duration: event.duration_ms ?? null,
        fingerprint: event.engine_fingerprint ?? null,
      },
    );
    const resultId = result.Id;
    const extra = {
      dedupKey: event.dedup_key,
      sourceId,
      contentHash: event.content_hash,
      rawRecordId,
      status: event.outcome,
      recordJson: event.record_json,
      noticeTextMode: event.notice_text_mode,
      attachmentText: event.attachment_text,
      attachmentStatus: event.attachment?.status,
      resultId,
      engineFingerprint: event.engine_fingerprint,
    };

    const existing = await repo.lockByDedupHash(tx, repo.sha256Key(event.dedup_key));
    let tenderId;
    let replaceContent = true;
    if (!existing) {
      tenderId = await repo.insertTender(tx, projection, extra);
      await repo.addRevision(tx, { tenderId, action: 'create', comment: `Extracted in run #${this.runId}` });
    } else if (isHumanTouched(existing)) {
      tenderId = existing.Id;
      replaceContent = false;
      const current = await tx.one('SELECT RecordJson FROM tender.Tenders WHERE Id = @id', { id: big(tenderId) });
      if (current.RecordJson !== event.record_json) {
        await tx.query(
          `UPDATE tender.Tenders SET LatestResultId = @resultId, Status = N'review', AttachmentStatus = @attStatus,
              ContentHash = @contentHash, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
          { resultId: big(resultId), attStatus: event.attachment?.status ?? null, contentHash: event.content_hash, id: big(tenderId) },
        );
        await repo.addIssue(tx, tenderId, {
          reason: 'source_changed_after_manual_review',
          detail: `Run #${this.runId} produced a different extraction (result #${resultId}). Your edits were kept - compare and accept the new result if it is better.`,
        });
        await repo.addRevision(tx, { tenderId, action: 'source_update', comment: `New extraction kept aside (result #${resultId})` });
      }
    } else {
      tenderId = existing.Id;
      await repo.updateFromExtraction(tx, tenderId, projection, extra);
      const action = existing.DeletedAt ? 'restore' : existing.ContentHash !== event.content_hash ? 'source_update' : 'reprocess';
      await repo.addRevision(tx, { tenderId, action, comment: `Re-extracted in run #${this.runId}` });
    }

    if (replaceContent) {
      await repo.replaceEngineIssues(tx, tenderId, resultId, event.review_reasons, event.notes);
      await repo.replaceCpvs(tx, tenderId, projection.cpvs);
    }
    await repo.upsertAttachments(tx, {
      tenderId, family: event.family, kind: event.kind, record, fetches: event.fetches, engineAttachment: event.attachment,
      ocrText: event.ocr_text,
    });
    if (event.ocr_text && replaceContent) {
      await repo.addIssue(tx, tenderId, { field: 'attachments', reason: 'ocr_text_available', severity: 'info',
        detail: 'The NIT PDF is scanned; OCR text is available in the Attachments tab for manual review.' });
    }
    await repo.refreshIssueCounters(tx, tenderId);
    await tx.query('UPDATE pipeline.ExtractionResults SET TenderId = @tenderId WHERE Id = @resultId',
      { tenderId: big(tenderId), resultId: big(resultId) });
    await this.#updateLedger(tx, rawRecordId, event, { tenderId });

    if (event.kind === 'amd' && event.family === 'in_ireps' && !existing?.ParentTenderId) {
      await this.#linkIrepsAmendment(tx, tenderId, projection);
    }
  }

  /** IREPS only: a unique match on family + notice_no + organisation, published no later. */
  async #linkIrepsAmendment(tx, tenderId, projection) {
    if (!projection.noticeNo) return;
    const candidates = await tx.many(
      `SELECT TOP (2) Id FROM tender.Tenders
        WHERE Id <> @id AND DeletedAt IS NULL AND DocKind = N'spn' AND ScriptName LIKE N'in[_]ireps%'
          AND NoticeNo = @noticeNo
          AND ((OrganizationName = @org) OR (OrganizationName IS NULL AND @org IS NULL))
          AND (PublishDate IS NULL OR @published IS NULL OR PublishDate <= @published)`,
      { id: big(tenderId), noticeNo: projection.noticeNo, org: projection.organizationName,
        published: { type: sql.DateTime2(0), value: projection.publishDate } },
    );
    if (candidates.length !== 1) return;
    const parentId = candidates[0].Id;
    await tx.query(
      `UPDATE tender.Tenders SET ParentTenderId = @parentId WHERE Id = @id;
       UPDATE tender.Tenders SET CorrigendumPending = 1, UpdatedAt = SYSUTCDATETIME() WHERE Id = @parentId;`,
      { parentId: big(parentId), id: big(tenderId) },
    );
    await repo.addIssue(tx, parentId, { field: 'attachments', reason: 'corrigendum_received', severity: 'info',
      detail: `Corrigendum TND-${String(tenderId).padStart(6, '0')} was published; attachments were queued for re-check.` });
    await repo.refreshIssueCounters(tx, parentId);
    this.linkedParents.add(parentId);
  }

  async close() {
    await this.flush();
    await this.chain;
    if (this.error) throw this.error;
  }
}
