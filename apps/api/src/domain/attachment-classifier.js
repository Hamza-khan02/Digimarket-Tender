/**
 * AttachmentFailureClassifier - turns the engine's free-text download/parse details into
 * an actionable status. Order matters: an S3 Glacier object answers HTTP 403 with
 * `InvalidObjectState`, which is "archived" (restore it), not "blocked" (portal refusal).
 */
export const ATTACHMENT_STATUS_HELP = {
  archived: 'The file sits in cold storage (S3 Glacier). Restore it or upload a copy manually.',
  blocked: 'The portal refused the download (401/403/429 - possibly CAPTCHA or geo-blocking). Download it in a browser and upload it manually.',
  scanned: 'The PDF has no text layer (scanned image). Enable OCR or review it manually.',
  unreadable: 'The file is corrupt, encrypted or not the expected format.',
  no_boq: 'The archive was read but contains no recognisable BOQ table.',
  failed: 'The download failed (network error or timeout). Retry later.',
  skipped: 'Not downloaded (offline mode or attachment processing switched off).',
};

export function classifyFailure(detail = '') {
  const d = String(detail);
  if (/InvalidObjectState|DEEP_ARCHIVE|GLACIER/i.test(d)) return 'archived';
  if (/egress blocked/i.test(d)) return 'blocked';
  if (/HTTP (401|403|429)\b/.test(d)) return 'blocked';
  if (/no text layer|scanned/i.test(d)) return 'scanned';
  if (/no BOQ table|no BOQ workbook/i.test(d)) return 'no_boq';
  if (/unreadable|BadZipFile|UnsafeArchive|not a zip|encrypted|password/i.test(d)) return 'unreadable';
  if (/offline mode|switched off/i.test(d)) return 'skipped';
  return 'failed';
}

/**
 * Status of one attachment row after a run: the per-URL fetch telemetry decides whether
 * the download worked; the engine's record-level detail refines parse failures for the
 * processable attachment (NIT PDF / tender ZIP).
 */
export function attachmentStatus({ processable, fetch, engineAttachment }) {
  if (!processable) return { status: 'not_required', detail: null };
  if (!fetch) {
    if (engineAttachment?.status === 'skipped') return { status: 'skipped', detail: engineAttachment.detail };
    return { status: 'pending', detail: engineAttachment?.detail ?? null };
  }
  if (fetch.status === 'skipped') return { status: 'skipped', detail: fetch.detail };
  if (fetch.status !== 'ok') return { status: classifyFailure(fetch.detail), detail: fetch.detail };
  if (engineAttachment?.status === 'failed') return { status: classifyFailure(engineAttachment.detail), detail: engineAttachment.detail };
  const status = fetch.source === 'manual' ? 'manual' : fetch.from_cache ? 'cached' : 'downloaded';
  return { status, detail: engineAttachment?.detail || fetch.detail };
}
