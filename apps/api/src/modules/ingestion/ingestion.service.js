/**
 * Ingestion: zero-trust intake of uploaded files.
 *
 * * Type is decided by **magic bytes**, never by the file name: `%PDF`, `PK` (ZIP/XLSX),
 *   `D0 CF 11 E0` (legacy XLS), or a parseable JSON array/object for scraper exports.
 * * Files are stored as `uploads/<documentId>/<sanitised original name>` - the original name
 *   is kept because the engine derives `script_name` from it when a record lacks one.
 * * Scraper exports are parsed once; only the engine's five input fields are kept, the
 *   notice text is stored once (GZIP, readable with DECOMPRESS in SSMS) and every record
 *   becomes a `pending` row of the completeness ledger.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, sql, withTransaction } from '../../core/db/database.js';
import { env } from '../../core/config/env.js';
import { problems } from '../../core/http/problem.js';
import { compressText, documentDir, readMagic, relativeToStorage, sanitizeFileName, sha256File } from '../../core/storage.js';
import { sourceFamily } from '../../domain/index.js';
import { getSetting } from '../system/settings.service.js';

export const ALLOWED_EXTENSIONS = new Set(['.json', '.pdf', '.zip', '.xls', '.xlsx']);
const MB = 1024 * 1024;
const BOM = String.fromCharCode(0xfeff);
const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
const MAX_RECORDS = 50_000;

export function detectType(magic, extension) {
  const head = magic.toString('latin1');
  if (extension === '.json') {
    const firstChar = stripBom(magic.toString('utf8')).trimStart()[0];
    return firstChar === '[' || firstChar === '{' ? 'scraper_json' : null;
  }
  if (extension === '.pdf') return head.startsWith('%PDF') ? 'pdf' : null;
  if (extension === '.zip') return head.startsWith('PK') ? 'zip' : null;
  if (extension === '.xlsx') return head.startsWith('PK') ? 'xlsx' : null;
  if (extension === '.xls') return magic.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])) ? 'xls' : null;
  return null;
}

/** Parses and checks a scraper export; returns only the engine's input fields per record. */
export async function parseScraperExport(file, originalName) {
  let data;
  try {
    data = JSON.parse(stripBom(await fs.readFile(file, 'utf8')));
  } catch (err) {
    throw problems.unprocessable(`Not valid JSON: ${err.message.slice(0, 160)}`, 'INVALID_JSON');
  }
  if (data && !Array.isArray(data) && typeof data === 'object') data = [data];
  if (!Array.isArray(data) || data.length === 0) throw problems.unprocessable('Expected a non-empty JSON array of records.', 'INVALID_EXPORT');
  if (data.length > MAX_RECORDS) throw problems.unprocessable(`At most ${MAX_RECORDS} records per file.`, 'TOO_MANY_RECORDS');
  const fallbackScript = path.basename(originalName).split('_2')[0];
  const records = [];
  let missingText = 0;
  for (const [index, item] of data.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw problems.unprocessable(`Record #${index} is not an object.`, 'INVALID_EXPORT');
    }
    const noticeText = typeof item.notice_text === 'string' ? item.notice_text : '';
    if (!noticeText) missingText += 1;
    records.push({
      index,
      scriptName: String(item.script_name || fallbackScript).slice(0, 64),
      noticeUrl: typeof item.notice_url === 'string' ? item.notice_url.slice(0, 2000) : null,
      crawledAt: item.crawled_at === undefined || item.crawled_at === null ? null : String(item.crawled_at).slice(0, 64),
      attachments: Array.isArray(item.attachments) ? item.attachments : [],
      noticeText,
    });
  }
  if (missingText === records.length) throw problems.unprocessable('No record has a notice_text field - is this a scraper export?', 'INVALID_EXPORT');
  return { records, missingText, scriptNames: [...new Set(records.map((r) => r.scriptName))] };
}

async function bulkInsertRawRecords(tx, documentId, records, sourceIds) {
  const table = new sql.Table('ingest.RawRecords');
  table.create = false;
  table.columns.add('DocumentId', sql.Int, { nullable: false });
  table.columns.add('RecordIndex', sql.Int, { nullable: false });
  table.columns.add('ScriptName', sql.NVarChar(64), { nullable: false });
  table.columns.add('SourceId', sql.SmallInt, { nullable: true });
  table.columns.add('NoticeUrl', sql.NVarChar(2000), { nullable: true });
  table.columns.add('CrawledAtRaw', sql.NVarChar(64), { nullable: true });
  table.columns.add('AttachmentsJson', sql.NVarChar(sql.MAX), { nullable: true });
  table.columns.add('NoticeTextZ', sql.VarBinary(sql.MAX), { nullable: true });
  table.columns.add('NoticeTextLength', sql.Int, { nullable: true });
  table.columns.add('ProcessingStatus', sql.NVarChar(16), { nullable: false });
  table.columns.add('CreatedAt', sql.DateTime2(3), { nullable: false });
  table.columns.add('UpdatedAt', sql.DateTime2(3), { nullable: false });
  const now = new Date();
  for (const r of records) {
    table.rows.add(documentId, r.index, r.scriptName, sourceIds.get(sourceFamily(r.scriptName)) ?? null, r.noticeUrl, r.crawledAt,
      JSON.stringify(r.attachments), compressText(r.noticeText), r.noticeText.length, 'pending', now, now);
  }
  await tx.bulk(table);
}

async function enforceQuota(userId) {
  const quota = await getSetting('ingest.dailyQuotaPerUser', 200);
  const row = await db.one(
    `SELECT COUNT(*) AS n FROM ingest.Documents WHERE UploadedBy = @userId AND CreatedAt >= CAST(SYSUTCDATETIME() AS DATE)`, { userId });
  if (row.n >= quota) throw problems.tooMany(`Daily upload quota of ${quota} files reached.`, 'UPLOAD_QUOTA');
}

/**
 * Validates and stores one uploaded file (multer temp file) as an ingest.Documents row.
 * Returns the created document; throws a Problem for rejected files.
 */
export async function storeFile(file, { purpose, userId, allowedTypes, expectedCount = null, manifest = null, tenderId = null, attachmentId = null }) {
  await enforceQuota(userId);
  const originalName = sanitizeFileName(file.originalname);
  const extension = path.extname(originalName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw problems.unsupported(`${extension || 'Files without an extension'} are not accepted.`);
  const type = detectType(await readMagic(file.path, 64), extension);
  if (!type) throw problems.unsupported(`The content of ${originalName} does not match its ${extension} extension.`);
  if (allowedTypes && !allowedTypes.includes(type)) {
    throw problems.unsupported(`${type.toUpperCase()} is not accepted here (expected ${allowedTypes.join(', ')}).`);
  }
  const limitMb = type === 'scraper_json'
    ? await getSetting('ingest.maxUploadMbJson', env.UPLOAD_MAX_MB_JSON)
    : await getSetting('ingest.maxUploadMbFile', env.UPLOAD_MAX_MB_FILE);
  if (file.size > limitMb * MB) throw problems.tooLarge(`${originalName} exceeds the ${limitMb} MB limit for this file type.`);
  if (type === 'scraper_json' && purpose !== 'extraction') throw problems.badRequest('Scraper exports can only be uploaded for extraction.', 'WRONG_PURPOSE');
  if (type !== 'scraper_json' && purpose === 'extraction') {
    throw problems.badRequest(`${originalName} is a ${type.toUpperCase()}: upload it for inspection or as a tender attachment.`, 'WRONG_PURPOSE');
  }

  const sha256 = await sha256File(file.path);
  const parsed = type === 'scraper_json' ? await parseScraperExport(file.path, originalName) : null;
  const duplicate = await db.one(
    'SELECT TOP (1) Id FROM ingest.Documents WHERE Sha256 = @sha AND Purpose = @purpose AND DeletedAt IS NULL ORDER BY Id DESC',
    { sha: sha256, purpose });
  const sourceIds = new Map((await db.many('SELECT Id, Family FROM registry.Sources')).map((s) => [s.Family, s.Id]));

  let finalPath = null;
  try {
    const document = await withTransaction(async (tx) => {
      const row = await tx.one(
        `INSERT INTO ingest.Documents (OriginalName, StoragePath, Sha256, SizeBytes, Extension, MimeType, DocumentType, Purpose, Status,
            RecordCount, DetectedScriptNames, ExpectedRecordCount, ManifestJson, TenderId, AttachmentId, UploadedBy)
         OUTPUT inserted.Id, inserted.CreatedAt
         VALUES (@name, N'', @sha, @size, @ext, @mime, @type, @purpose, @status, @records, @scripts, @expected, @manifest,
            @tenderId, @attachmentId, @userId)`,
        {
          name: file.originalname.slice(0, 260), sha: sha256, size: { type: sql.BigInt, value: file.size }, ext: extension,
          mime: file.mimetype?.slice(0, 100) ?? null, type, purpose, status: parsed ? 'parsed' : 'uploaded',
          records: parsed?.records.length ?? null, scripts: parsed?.scriptNames.join(', ').slice(0, 1000) ?? null,
          expected: expectedCount, manifest: { type: sql.NVarChar(sql.MAX), value: manifest ? JSON.stringify(manifest) : null },
          tenderId: { type: sql.BigInt, value: tenderId }, attachmentId: { type: sql.BigInt, value: attachmentId }, userId,
        },
      );
      const dir = documentDir(row.Id);
      await fs.mkdir(dir, { recursive: true });
      finalPath = path.join(dir, originalName);
      await fs.copyFile(file.path, finalPath);
      await tx.query('UPDATE ingest.Documents SET StoragePath = @path WHERE Id = @id', { path: relativeToStorage(finalPath), id: row.Id });
      if (parsed) await bulkInsertRawRecords(tx, row.Id, parsed.records, sourceIds);
      return row;
    });
    return {
      id: document.Id, name: file.originalname, type, purpose, size: file.size, sha256, records: parsed?.records.length ?? null,
      scriptNames: parsed?.scriptNames ?? [], recordsWithoutText: parsed?.missingText ?? 0,
      duplicateOf: duplicate?.Id ?? null, createdAt: document.CreatedAt,
    };
  } catch (err) {
    if (finalPath) await fs.rm(path.dirname(finalPath), { recursive: true, force: true });
    throw err;
  }
}

/** Manifest: JSON array (strings or {id|url|notice_no}) or one reference per line. */
export function parseManifest(text) {
  if (!text?.trim()) return null;
  let items;
  try {
    const parsed = JSON.parse(text);
    items = Array.isArray(parsed) ? parsed : parsed.items;
  } catch {
    items = text.split(/\r?\n/);
  }
  if (!Array.isArray(items)) throw problems.badRequest('The manifest must be a JSON array or one reference per line.', 'INVALID_MANIFEST');
  const refs = items.map((x) => (typeof x === 'object' && x ? x.id ?? x.url ?? x.notice_no : x))
    .map((x) => String(x ?? '').trim()).filter(Boolean);
  if (refs.length > MAX_RECORDS) throw problems.badRequest(`At most ${MAX_RECORDS} manifest entries.`, 'INVALID_MANIFEST');
  return refs;
}
