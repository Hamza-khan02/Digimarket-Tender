/**
 * TenderProjector - maps an engine output record to the promoted, indexed columns of
 * tender.Tenders. Used on ingestion *and* after manual edits, so the mapping lives in
 * exactly one place. The full record stays in RecordJson as the source of truth.
 */
export const NOTICE_TEXT_PLACEHOLDER = '@@PRISM:NOTICE_TEXT@@';
const KIND_SUFFIXES = ['spn', 'ca', 'amd', 'pp'];

export function sourceFamily(scriptName = '') {
  for (const suffix of KIND_SUFFIXES) if (scriptName.endsWith(`_${suffix}`)) return scriptName.slice(0, -(suffix.length + 1));
  return scriptName;
}

export function docKind(scriptName = '') {
  return KIND_SUFFIXES.find((suffix) => scriptName.endsWith(`_${suffix}`)) ?? 'spn';
}

/** Engine dates are portal wall-clock times "YYYY/MM/DD HH:MM:SS"; stored as-is (UTC-tagged). */
export function parseEngineDate(value) {
  if (typeof value !== 'string') return null;
  const m = value.match(/^(\d{4})[/-](\d{2})[/-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00'] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  return Number.isNaN(date.getTime()) ? null : date;
}

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

export function cpvCodes(record) {
  const codes = (record.cpvs ?? []).map((c) => String(c?.cpv_code ?? '')).filter((c) => /^\d{8}$/.test(c));
  return [...new Set(codes)];
}

export function project(record) {
  const amount = typeof record.est_amount === 'number' && record.est_amount > 0 ? Math.round(record.est_amount * 100) / 100 : null;
  const cpvs = cpvCodes(record);
  const scriptName = record.script_name ?? '';
  return {
    scriptName,
    docKind: docKind(scriptName),
    identifier: text(record.identifier, 4000),
    noticeNo: text(record.notice_no, 500),
    localTitle: text(record.local_title, 4000),
    noticeTitle: text(record.notice_title, 100_000),
    organizationName: text(record.customer_details?.[0]?.org_name, 1000),
    performanceCountry: text(record.performance_country?.[0]?.performance_country, 2)?.toUpperCase() ?? null,
    mainLanguage: text(record.main_language, 8)?.toUpperCase() ?? null,
    publishDate: parseEngineDate(record.publish_date),
    noticeDeadline: parseEngineDate(record.notice_deadline),
    isDeadlineAssumed: Boolean(record.is_deadline_assumed),
    estAmount: amount !== null && amount < 1e17 ? amount : null,
    currency: /^[A-Z]{3}$/.test(record.currency ?? '') ? record.currency : null,
    earnestMoneyDeposit: text(record.earnest_money_deposit, 500),
    contractDuration: text(record.contract_duration, 500),
    noticeType: Number.isInteger(record.notice_type) ? record.notice_type : null,
    noticeContractType: text(record.notice_contract_type, 32),
    noticeUrl: text(record.notice_url, 2000),
    cpvs,
    cpvSummary: cpvs.slice(0, 6).join(', ') || null,
  };
}

/** Attachment roles mirror the engine's enrich(): only these are processed. */
export function attachmentRole(family, kind, attachment, noticeUrl) {
  const url = attachment.external_url ?? '';
  if (family === 'in_ireps' && (url.includes('viewNitPdf') || (url && url === noticeUrl && url.toLowerCase().endsWith('.pdf')))) {
    return 'nit_pdf';
  }
  if (family === 'in_mahatenders' && kind !== 'ca'
      && ((attachment.file_type ?? '').toLowerCase() === 'zip' || url.toLowerCase().endsWith('.zip'))) {
    return 'tender_zip';
  }
  return 'other';
}

export const isProcessableFamily = (family, kind) => family === 'in_ireps' || (family === 'in_mahatenders' && kind !== 'ca');
