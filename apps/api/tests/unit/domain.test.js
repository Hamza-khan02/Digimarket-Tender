import { describe, expect, it } from 'vitest';
import {
  attachmentRole, attachmentStatus, canApprove, canReject, classifyFailure, derivedStatus, docKind, isHumanTouched,
  issuesResolvedByEdit, parseEngineDate, project, sourceFamily,
} from '../../src/domain/index.js';
import { csvCell, neutralise } from '../../src/domain/export-formatter.js';

describe('TenderProjector', () => {
  const record = {
    script_name: 'in_ireps_spn', notice_no: ' 04261006 ', local_title: 'Supply of brake blocks', notice_title: 'Supply Of Brake Blocks',
    customer_details: [{ org_name: 'Northern Railway' }], performance_country: [{ performance_country: 'in' }], main_language: 'en',
    publish_date: '2026/11/20 10:00:00', notice_deadline: '2026/12/05 15:00:00', is_deadline_assumed: false, est_amount: 5000000,
    currency: 'INR', earnest_money_deposit: '13000', cpvs: [{ cpv_code: '34940000' }, { cpv_code: 'bad' }, { cpv_code: '34940000' }],
    notice_type: 4,
  };

  it('promotes the engine fields to indexed columns', () => {
    const p = project(record);
    expect(p).toMatchObject({ scriptName: 'in_ireps_spn', docKind: 'spn', noticeNo: '04261006', organizationName: 'Northern Railway',
      performanceCountry: 'IN', mainLanguage: 'EN', estAmount: 5000000, currency: 'INR', earnestMoneyDeposit: '13000', noticeType: 4 });
    expect(p.cpvs).toEqual(['34940000']);
    expect(p.publishDate.toISOString()).toBe('2026-11-20T10:00:00.000Z');
  });

  it('treats 0.0 amounts as "not stated" and rejects invalid currencies', () => {
    const p = project({ ...record, est_amount: 0.0, currency: 'rupees' });
    expect(p.estAmount).toBeNull();
    expect(p.currency).toBeNull();
  });

  it('parses engine dates as portal wall-clock time', () => {
    expect(parseEngineDate('2026/03/15 15:00:00').toISOString()).toBe('2026-03-15T15:00:00.000Z');
    expect(parseEngineDate('2026-03-15').toISOString()).toBe('2026-03-15T00:00:00.000Z');
    expect(parseEngineDate('soon')).toBeNull();
    expect(parseEngineDate(null)).toBeNull();
  });

  it('derives family and kind like the engine settings module', () => {
    expect(sourceFamily('in_mahatenders_spn')).toBe('in_mahatenders');
    expect(sourceFamily('in_mahatenders')).toBe('in_mahatenders');
    expect(docKind('eu_tedeuropa_amd')).toBe('amd');
    expect(docKind('in_mahatenders')).toBe('spn');
  });

  it('marks only the attachments the engine processes', () => {
    expect(attachmentRole('in_ireps', 'spn', { external_url: 'https://x/viewNitPdf_1.pdf' })).toBe('nit_pdf');
    expect(attachmentRole('in_mahatenders', 'spn', { external_url: 'https://x/a.zip' })).toBe('tender_zip');
    expect(attachmentRole('in_mahatenders', 'ca', { external_url: 'https://x/a.zip' })).toBe('other');
    expect(attachmentRole('gb_findtenserv', 'spn', { external_url: 'https://x/a.pdf' })).toBe('other');
  });
});

describe('AttachmentFailureClassifier', () => {
  it.each([
    ['tender ZIP: HTTP 403 (InvalidObjectState)', 'archived'],
    ['NIT PDF: HTTP 403', 'blocked'],
    ['NIT PDF: HTTP 429', 'blocked'],
    ['egress blocked: intranet resolves to 10.0.0.1', 'blocked'],
    ['NIT PDF has no text layer (scanned); OCR is not part of the MVP', 'scanned'],
    ['no BOQ table found in boq.xlsx', 'no_boq'],
    ['tender ZIP: BadZipFile: File is not a zip file', 'unreadable'],
    ['offline mode and file not in cache', 'skipped'],
    ['TransportError: timed out', 'failed'],
  ])('%s -> %s', (detail, expected) => expect(classifyFailure(detail)).toBe(expected));

  it('combines fetch telemetry with the engine parse result', () => {
    expect(attachmentStatus({ processable: false })).toEqual({ status: 'not_required', detail: null });
    expect(attachmentStatus({ processable: true, fetch: { status: 'ok', from_cache: true, source: 'cache' }, engineAttachment: { status: 'ok', detail: 'NIT PDF, 3 pages' } }).status).toBe('cached');
    expect(attachmentStatus({ processable: true, fetch: { status: 'ok', source: 'manual', from_cache: true }, engineAttachment: { status: 'ok' } }).status).toBe('manual');
    expect(attachmentStatus({ processable: true, fetch: { status: 'ok', from_cache: false, source: 'network' }, engineAttachment: { status: 'failed', detail: 'NIT PDF has no text layer (scanned)' } }).status).toBe('scanned');
    expect(attachmentStatus({ processable: true, fetch: { status: 'failed', detail: 'HTTP 403 (InvalidObjectState)' } }).status).toBe('archived');
  });
});

describe('ReviewPolicy', () => {
  it('is valid only without schema errors and open review issues', () => {
    expect(derivedStatus({ schemaErrors: 0, openReviewIssues: 0 })).toBe('valid');
    expect(derivedStatus({ schemaErrors: 1, openReviewIssues: 0 })).toBe('review');
    expect(derivedStatus({ schemaErrors: 0, openReviewIssues: 2 })).toBe('review');
  });

  it('blocks approval while schema errors exist and requires a rejection reason', () => {
    expect(canApprove({ status: 'review', schemaErrors: 2 })).toMatchObject({ ok: false, code: 'SCHEMA_ERRORS_PRESENT' });
    expect(canApprove({ status: 'review', schemaErrors: 0 })).toEqual({ ok: true });
    expect(canReject({ status: 'review', reason: '' })).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
  });

  it('auto-resolves issues of edited fields, and translation issues on title/summary edits', () => {
    expect(issuesResolvedByEdit({ Field: 'cpvs', Reason: 'cpv_needs_classification' }, new Set(['cpvs']))).toBe(true);
    expect(issuesResolvedByEdit({ Field: 'notice_title', Reason: 'needs_translation' }, new Set(['notice_summary_english']))).toBe(true);
    expect(issuesResolvedByEdit({ Field: '*', Reason: 'extractor_error' }, new Set(['cpvs']))).toBe(false);
  });

  it('protects human work from silent overwrites', () => {
    expect(isHumanTouched({ IsManuallyEdited: 1, Status: 'review' })).toBe(true);
    expect(isHumanTouched({ IsManuallyEdited: 0, Status: 'approved' })).toBe(true);
    expect(isHumanTouched({ IsManuallyEdited: 0, Status: 'valid' })).toBe(false);
  });
});

describe('ExportFormatter', () => {
  it('neutralises spreadsheet formula injection', () => {
    expect(neutralise('=HYPERLINK("http://evil")')).toBe('\'=HYPERLINK("http://evil")');
    expect(neutralise('+1+1')).toBe("'+1+1");
    expect(neutralise('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(neutralise(-5)).toBe(-5);
    expect(neutralise('Road works')).toBe('Road works');
  });

  it('quotes CSV cells correctly', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
  });
});
