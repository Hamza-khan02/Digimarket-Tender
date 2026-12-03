/**
 * Status vocabulary: label + tone + icon, so a state is never conveyed by colour alone.
 * Tones map to the semantic badge styles; chart colours use the validated --viz-* tokens.
 */
import {
  AlertTriangle, Archive, Ban, CheckCircle2, CircleDashed, CircleSlash, Clock, Copy, FileWarning, Hourglass, Loader2,
  Lock, PauseCircle, ScanLine, ShieldCheck, XCircle,
} from 'lucide-react';

export const TENDER_STATUS = {
  valid: { label: 'Valid', tone: 'ok', icon: CheckCircle2, viz: 'var(--viz-valid)' },
  approved: { label: 'Approved', tone: 'info', icon: ShieldCheck, viz: 'var(--viz-approved)' },
  review: { label: 'In review', tone: 'warn', icon: AlertTriangle, viz: 'var(--viz-review)' },
  rejected: { label: 'Rejected', tone: 'bad', icon: XCircle, viz: 'var(--viz-rejected)' },
};

export const RUN_STATUS = {
  queued: { label: 'Queued', tone: 'neutral', icon: Clock },
  running: { label: 'Running', tone: 'info', icon: Loader2, spin: true },
  completed: { label: 'Completed', tone: 'ok', icon: CheckCircle2 },
  completed_with_errors: { label: 'Completed with errors', tone: 'warn', icon: AlertTriangle },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: PauseCircle },
};

export const OUTCOME = {
  valid: { label: 'Valid', tone: 'ok', icon: CheckCircle2, viz: 'var(--viz-valid)' },
  review: { label: 'Review', tone: 'warn', icon: AlertTriangle, viz: 'var(--viz-review)' },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle, viz: 'var(--viz-rejected)' },
  duplicate: { label: 'Duplicate', tone: 'neutral', icon: Copy, viz: 'var(--viz-neutral)' },
  unchanged: { label: 'Unchanged', tone: 'neutral', icon: CircleDashed, viz: 'var(--viz-neutral)' },
  pending: { label: 'Pending', tone: 'neutral', icon: Hourglass, viz: 'var(--viz-neutral)' },
};

export const DOCUMENT_STATUS = {
  uploaded: { label: 'Uploaded', tone: 'neutral', icon: Clock },
  parsed: { label: 'Ready', tone: 'info', icon: CheckCircle2 },
  invalid: { label: 'Invalid', tone: 'bad', icon: XCircle },
  queued: { label: 'Queued', tone: 'neutral', icon: Clock },
  processing: { label: 'Processing', tone: 'info', icon: Loader2, spin: true },
  processed: { label: 'Processed', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
};

export const ATTACHMENT_STATUS = {
  not_required: { label: 'Not processed', tone: 'neutral', icon: CircleSlash },
  pending: { label: 'Pending', tone: 'neutral', icon: Hourglass },
  downloaded: { label: 'Downloaded', tone: 'ok', icon: CheckCircle2 },
  cached: { label: 'Cached', tone: 'ok', icon: CheckCircle2 },
  manual: { label: 'Manual upload', tone: 'info', icon: ShieldCheck },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  blocked: { label: 'Blocked', tone: 'bad', icon: Lock },
  archived: { label: 'Archived', tone: 'warn', icon: Archive },
  scanned: { label: 'Scanned PDF', tone: 'warn', icon: ScanLine },
  unreadable: { label: 'Unreadable', tone: 'bad', icon: FileWarning },
  no_boq: { label: 'No BOQ', tone: 'warn', icon: FileWarning },
  skipped: { label: 'Skipped', tone: 'neutral', icon: Ban },
};

export const HEALTH_STATUS = {
  unknown: { label: 'Unknown', tone: 'neutral', icon: CircleDashed },
  healthy: { label: 'Healthy', tone: 'ok', icon: CheckCircle2 },
  degraded: { label: 'Degraded', tone: 'warn', icon: AlertTriangle },
  down: { label: 'Down', tone: 'bad', icon: XCircle },
};

/** Plain-language explanations for the engine's review reasons. */
export const REASON_HELP = {
  schema_violation: 'A value breaks the client schema.json - fix the field and revalidate.',
  needs_translation: 'Non-English notice: provide the English title and summary (AI translation is off).',
  cpv_needs_classification: 'No CPV at source; a broad default was written. Set the correct CPV code.',
  cpv_category_unmapped: 'The portal category has no CPV mapping. Set the CPV and consider adding the mapping.',
  value_not_on_page_and_boq_unavailable: 'Estimated value is "NA" on the page and the BOQ could not be read - upload the BOQ or enter the value.',
  nit_pdf_unavailable: 'The IREPS NIT PDF could not be downloaded or read - retry or upload it manually.',
  placeholder_title_without_description: 'The title is a placeholder ("As per BOQ") and there is no description - take the title from the documents.',
  no_cpv_on_page: 'The notice page has no CPV code - set it from the tender documents.',
  language_not_found: 'The notice language could not be determined.',
  unknown_source: 'No extractor exists for this source.',
  extractor_error: 'The extractor crashed on this page - check the notice text.',
  source_changed_after_manual_review: 'The source changed after you edited it. Compare with the new extraction and accept it if it is better.',
  ai_value_without_evidence: 'An AI value was rejected because it is not in the notice.',
  llm_unavailable: 'The AI provider failed; rule values were kept.',
  corrigendum_received: 'A corrigendum was published for this tender; attachments were re-checked.',
  ocr_text_available: 'OCR text of the scanned PDF is available for manual review.',
};
