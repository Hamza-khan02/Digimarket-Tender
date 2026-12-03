/**
 * ReviewPolicy - the human-in-the-loop status rules.
 *
 * * valid    : no schema issues and no unresolved review issues
 * * review   : anything still open
 * * approved : a reviewer accepted the record (requires zero schema issues)
 * * rejected : a reviewer rejected it (requires a reason)
 * Validated Tenders = valid + approved.
 */
export const VALIDATED_STATUSES = ['valid', 'approved'];

export function derivedStatus({ schemaErrors, openReviewIssues }) {
  return schemaErrors === 0 && openReviewIssues === 0 ? 'valid' : 'review';
}

export function canApprove({ status, schemaErrors }) {
  if (status === 'approved') return { ok: false, code: 'ALREADY_APPROVED', detail: 'The tender is already approved.' };
  if (schemaErrors > 0) {
    return { ok: false, code: 'SCHEMA_ERRORS_PRESENT', detail: `Fix the ${schemaErrors} schema error(s) and revalidate before approving.` };
  }
  return { ok: true };
}

export function canReject({ status, reason }) {
  if (status === 'rejected') return { ok: false, code: 'ALREADY_REJECTED', detail: 'The tender is already rejected.' };
  if (!reason || reason.trim().length < 3) return { ok: false, code: 'REASON_REQUIRED', detail: 'Give a reason for the rejection.' };
  return { ok: true };
}

/** Engine reasons that a manual edit of the named field resolves automatically. */
export function issuesResolvedByEdit(issue, editedFields) {
  if (editedFields.has(issue.Field)) return true;
  if (issue.Reason === 'needs_translation') return editedFields.has('notice_title') || editedFields.has('notice_summary_english');
  if (issue.Field === '*') return false;
  return false;
}

/** A source change after human intervention must not silently overwrite their work. */
export const isHumanTouched = (tender) => Boolean(tender.IsManuallyEdited) || ['approved', 'rejected'].includes(tender.Status);
