import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
/**
 * Fixture API for UI tests. Shapes mirror the real PRISM API responses so the console is
 * exercised exactly as in production (paging meta, ETags, Problem Details, SSE).
 */
const now = Date.now();
const iso = (offsetDays = 0) => new Date(now + offsetDays * 86_400_000).toISOString();
const portal = (offsetDays) => { const d = new Date(now + offsetDays * 86_400_000); d.setUTCHours(15, 0, 0, 0); return d.toISOString(); };

export const user = { id: 1, email: 'admin@prism.local', fullName: 'Ayesha Rahman', role: 'Admin', mfaEnabled: true, lastLoginAt: iso(-1),
  preferences: { mode: 'light', theme: 'navy', density: 'comfortable', textSize: 'M', closingSoonDays: 3, alerts: {} } };

const sources = [
  { id: 1, family: 'gb_findtenserv', displayName: 'Find a Tender (UK)', countryCode: 'GB', defaultCurrency: 'GBP', defaultLanguage: 'EN', baseUrl: 'https://www.find-tender.service.gov.uk', accessMethod: 'scraper_export', attachmentRole: null, hasExtractor: true, requiresRegion: null, rateLimitPerMinute: 60, healthStatus: 'healthy', lastHealthCheckAt: iso(-0.1), lastLatencyMs: 412, isActive: true, notes: null, stats: { tenders: 306, validated: 305, review: 1, attachmentIssues: 0, recordsReceived: 307, lastTenderAt: iso(-1), validatedRate: 99.7 } },
  { id: 2, family: 'in_mahatenders', displayName: 'Mahatenders (Maharashtra, IN)', countryCode: 'IN', defaultCurrency: 'INR', defaultLanguage: 'EN', baseUrl: 'https://mahatenders.gov.in', accessMethod: 'scraper_export', attachmentRole: 'tender_zip', hasExtractor: true, requiresRegion: null, rateLimitPerMinute: 30, healthStatus: 'degraded', lastHealthCheckAt: iso(-0.2), lastLatencyMs: 4810, isActive: true, notes: null, stats: { tenders: 93, validated: 74, review: 19, attachmentIssues: 19, recordsReceived: 93, lastTenderAt: iso(-1), validatedRate: 79.6 } },
  { id: 3, family: 'in_ireps', displayName: 'IREPS - Indian Railways', countryCode: 'IN', defaultCurrency: 'INR', defaultLanguage: 'EN', baseUrl: 'https://www.ireps.gov.in', accessMethod: 'scraper_export', attachmentRole: 'nit_pdf', hasExtractor: true, requiresRegion: null, rateLimitPerMinute: 30, healthStatus: 'healthy', lastHealthCheckAt: iso(-0.3), lastLatencyMs: 820, isActive: true, notes: null, stats: { tenders: 50, validated: 12, review: 38, attachmentIssues: 0, recordsReceived: 50, lastTenderAt: iso(-2), validatedRate: 24 } },
  { id: 4, family: 'eu_tedeuropa', displayName: 'TED - Tenders Electronic Daily (EU)', countryCode: null, defaultCurrency: null, defaultLanguage: null, baseUrl: 'https://ted.europa.eu', accessMethod: 'official_api', attachmentRole: null, hasExtractor: true, requiresRegion: null, rateLimitPerMinute: 120, healthStatus: 'healthy', lastHealthCheckAt: iso(-0.4), lastLatencyMs: 233, isActive: true, notes: null, stats: { tenders: 50, validated: 9, review: 41, attachmentIssues: 0, recordsReceived: 50, lastTenderAt: iso(-3), validatedRate: 18 } },
  { id: 5, family: 'fr_marcheson', displayName: 'Marchés Online (FR)', countryCode: 'FR', defaultCurrency: 'EUR', defaultLanguage: 'FR', baseUrl: 'https://www.marchesonline.com', accessMethod: 'scraper_export', attachmentRole: null, hasExtractor: true, requiresRegion: 'FR', rateLimitPerMinute: 20, healthStatus: 'down', lastHealthCheckAt: iso(-0.5), lastLatencyMs: null, isActive: true, notes: 'Geo-restricted', stats: { tenders: 67, validated: 3, review: 64, attachmentIssues: 0, recordsReceived: 67, lastTenderAt: iso(-3), validatedRate: 4.5 } },
];

const titles = [
  ['Supply of Brake Blocks for LHB Coaches', 'Northern Railway', 3, 'review', 'EN', 0, 'INR'],
  ['Construction of Compound Wall at Zilla Parishad School, Miraj', 'Executive Engineer, PWD Miraj', 2, 'valid', 'EN', 5_000_000, 'INR'],
  ['Marché de travaux de voirie - réfection de chaussées', 'Commune de Lyon', 5, 'review', 'FR', 1_250_000, 'EUR'],
  ['Provision of Cleaning Services for NHS Trust Sites', 'Leeds Teaching Hospitals NHS Trust', 1, 'approved', 'EN', 3_400_000, 'GBP'],
  ['Dostawa sprzętu medycznego dla szpitala wojewódzkiego', 'Szpital Wojewódzki w Krakowie', 4, 'review', 'PL', 820_000, 'EUR'],
  ['Repair of Railway Track Fittings, Bhopal Division', 'West Central Railway', 3, 'valid', 'EN', 2_150_000, 'INR'],
  ['Digital Transformation Consultancy Framework', 'Crown Commercial Service', 1, 'valid', 'EN', 12_000_000, 'GBP'],
  ['Desilting of Nallah in Ward K-East', 'Municipal Corporation of Greater Mumbai', 2, 'rejected', 'EN', 0, 'INR'],
];

export const tenders = Array.from({ length: 24 }, (_, i) => {
  const [title, org, sourceId, status, language, value, currency] = titles[i % titles.length];
  const source = sources.find((s) => s.id === sourceId);
  return {
    id: 1000 + i, code: `TND-${String(1000 + i).padStart(6, '0')}`, title: i < titles.length ? title : `${title} (${i})`, localTitle: title, organization: org,
    source: { id: source.id, name: source.displayName, family: source.family }, reference: `REF/${2026}/${400 + i}`, publishedAt: portal(-10 - i),
    closingAt: portal(2 + (i % 9)), isDeadlineAssumed: i % 5 === 0, estimatedValue: value || null, currency, status, openIssues: status === 'review' ? 2 : 0,
    schemaErrors: 0, scriptName: `${source.family}_spn`, docKind: 'spn', language, country: source.countryCode, attachmentStatus: sourceId === 3 ? 'ok' : 'not_required',
    cpvs: '34940000', assignee: i % 4 === 0 ? { id: 2, name: 'Rohan Mehta', dueAt: iso(2) } : null, isManual: false, edited: i % 6 === 0, corrigendumPending: false,
    parentId: null, watched: i % 3 === 0, createdAt: iso(-i), updatedAt: iso(-i / 2),
  };
});

const record = {
  script_name: 'in_ireps_spn', notice_no: '04261006', local_title: 'Supply of Brake Blocks for LHB Coaches', notice_title: 'Supply Of Brake Blocks For Lhb Coaches',
  local_description: 'Item 1: Composite brake block, quantity 12,000 Nos, consignee Coach Care Centre, Delhi.\nDelivery: within 45 days.',
  notice_summary_english: 'Supply of composite brake blocks (12,000 Nos) for LHB coaches, Coach Care Centre Delhi.', publish_date: '2026/11/20 10:00:00',
  notice_deadline: '2026/12/05 15:00:00', est_amount: 0.0, currency: 'INR', earnest_money_deposit: '13000', contract_duration: 'Days 45',
  eligibility: '1. Bidders must be RDSO approved vendors (supporting documents mandatory).', cpvs: [{ cpv_code: '34940000' }],
  customer_details: [{ org_name: 'Northern Railway', org_city: 'New Delhi', org_country: 'IN' }], performance_state: [{ performance_state: 'Delhi' }],
  lot_details: [{ lot_number: 1, lot_title: 'Composite brake blocks', lot_quantity: 12000, lot_quantity_uom: 'Nos', award_details: [] }], notice_type: 4,
  document_type_description: 'Open Tender', notice_contract_type: 'Supply', identifier: 'in_ireps_spn04261006= 4Supply of Brake Blocks2026/11/20 00:00:00',
};

export const tenderDetail = {
  ...tenders[0], title: 'Supply Of Brake Blocks For Lhb Coaches', reference: '04261006', noticeUrl: 'https://www.ireps.gov.in/viewNitPdf_5260497.pdf',
  identifier: record.identifier, etag: '"AAAAAAAAB9E"', watched: true, decision: null, capabilities: { reprocess: true, attachmentActions: true }, record,
  cpvs: ['34940000'],
  issues: [
    { id: 1, field: 'cpvs', path: 'cpvs', reason: 'cpv_needs_classification', detail: 'IREPS has no CPV at source (client uses AutoCPV); a broad default was written', severity: 'review', origin: 'rule', resolved: false, createdAt: iso(-1) },
    { id: 2, field: 'est_amount', path: 'est_amount', reason: 'value_not_published', detail: 'NIT PDF shows no advertised value / estimated rate', severity: 'info', origin: 'rule', resolved: false, createdAt: iso(-1) },
  ],
  attachments: [
    { id: 11, url: 'https://www.ireps.gov.in/viewNitPdf_5260497.pdf', fileName: 'NIT 04261006.pdf', description: 'Notice inviting tender', fileType: 'pdf', role: 'nit_pdf', processable: true, status: 'cached', detail: 'NIT PDF, 3 pages, format supply', help: null, source: 'engine-cache', attempts: 1, lastAttemptAt: iso(-1), size: 69171, sha256: 'a'.repeat(64), manual: false, hasOcr: false, sharedWithOtherTenders: 0 },
    { id: 12, url: 'https://www.ireps.gov.in/corrigendum_1.pdf', fileName: 'Corrigendum 1.pdf', description: null, fileType: 'pdf', role: 'other', processable: false, status: 'not_required', detail: null, help: null, source: null, attempts: 0, lastAttemptAt: null, size: null, sha256: null, manual: false, hasOcr: false, sharedWithOtherTenders: 0 },
  ],
  parent: null, amendments: [], results: [{ id: 77, runId: 12, outcome: 'review', attachmentStatus: 'ok', createdAt: iso(-1) }],
};

const run = (id, status, counts, extra = {}) => ({ id, type: 'extract', parentRunId: null, status, counts, processed: counts.total - counts.pending, expectedRecords: null, cancelRequested: false,
  queuedAt: iso(-id / 10), startedAt: iso(-id / 10), completedAt: status === 'running' ? null : iso(-id / 10 + 0.01), heartbeatAt: iso(0), durationSeconds: 262, error: null,
  engine: { version: '0.1.0', fingerprint: 'd268319c8e78d83cf3f5d8ec24ffd66ca774e463202e29549f2b2d7d54a08e4d' }, documents: ['eu_tedeuropa_2026-01-27.json', 'in_ireps_spn_2026-01-29.json'],
  createdBy: { id: 1, name: 'Ayesha Rahman' }, createdAt: iso(-id / 10), options: { useAttachments: true }, ...extra });

export const runs = [
  run(14, 'running', { total: 630, valid: 210, review: 95, failed: 0, duplicate: 41, unchanged: 0, pending: 284 }),
  run(13, 'completed', { total: 630, valid: 405, review: 162, failed: 0, duplicate: 63, unchanged: 0, pending: 0 }),
  run(12, 'completed_with_errors', { total: 50, valid: 0, review: 48, failed: 2, duplicate: 0, unchanged: 0, pending: 0 }),
  run(11, 'failed', { total: 93, valid: 0, review: 0, failed: 0, duplicate: 0, unchanged: 0, pending: 93 }, { error: 'cannot start the extraction runtime: spawn ENOENT' }),
];

const buckets = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(now - (29 - i) * 86_400_000);
  return { bucket: d.toISOString().slice(0, 10), valid: (i * 37) % 90 + 10, review: (i * 13) % 30 + 3, failed: i % 7 === 0 ? 4 : 0, duplicate: (i * 3) % 9, unchanged: (i * 11) % 40 };
});

const documents = [
  { id: 21, name: 'eu_tedeuropa_2026-01-27-11-38-07.json', type: 'scraper_json', purpose: 'extraction', status: 'processed', size: 13217673, sha256: 'b'.repeat(64), records: 50, scriptNames: ['eu_tedeuropa_ca', 'eu_tedeuropa_spn'], expectedRecords: 52, hasManifest: false, validationMessage: null, tenderId: null, uploadedBy: { id: 1, name: 'Ayesha Rahman' }, createdAt: iso(-1), updatedAt: iso(-1) },
  { id: 22, name: 'in_ireps_spn_2026-01-29-22-55-24.json', type: 'scraper_json', purpose: 'extraction', status: 'parsed', size: 930885, sha256: 'c'.repeat(64), records: 50, scriptNames: ['in_ireps_spn', 'in_ireps_amd'], expectedRecords: null, hasManifest: true, validationMessage: null, tenderId: null, uploadedBy: { id: 2, name: 'Rohan Mehta' }, createdAt: iso(-0.5), updatedAt: iso(-0.5) },
  { id: 23, name: 'BOQ_2191244.xlsx', type: 'xlsx', purpose: 'inspection', status: 'processed', size: 48211, sha256: 'd'.repeat(64), records: null, scriptNames: [], expectedRecords: null, hasManifest: false, validationMessage: null, tenderId: null, uploadedBy: { id: 1, name: 'Ayesha Rahman' }, createdAt: iso(-0.2), updatedAt: iso(-0.2) },
];

const paged = (data, url) => {
  const page = Number(url.searchParams.get('page') ?? 1);
  const pageSize = Number(url.searchParams.get('pageSize') ?? 25);
  return { data: data.slice((page - 1) * pageSize, page * pageSize), meta: { page, pageSize, total: data.length, totalPages: Math.max(1, Math.ceil(data.length / pageSize)) } };
};

const reviewQueue = tenders.filter((t) => t.status === 'review').map((t) => ({ ...t, issues: [{ field: 'cpvs', reason: t.language === 'EN' ? 'cpv_needs_classification' : 'needs_translation', detail: null }] }));

/* ---- DGMarket AI assistant ------------------------------------------------------------- */
const SCRIPT_NAMES = ['eu_tedeuropa_amd', 'eu_tedeuropa_ca', 'eu_tedeuropa_spn', 'fr_marcheson_ca', 'fr_marcheson_spn', 'gb_findtenserv_ca',
  'gb_findtenserv_spn', 'in_ireps_amd', 'in_ireps_spn', 'in_mahatenders_ca', 'in_mahatenders_spn'];
export const assistantStatus = { state: 'ready', error: null, mode: 'litellm', reason: 'AI through the LiteLLM Gateway (managed by PRISM).', provider: 'litellm',
  gateway: { state: 'ready', managed: true, url: 'http://127.0.0.1:4400', providersConfigured: ['Gemini'] }, aiMode: 'litellm', aiModeReason: 'LiteLLM: litellm_proxy/dgmarket-default (+2 fallback)',
  model: 'litellm_proxy/dgmarket-default', fallbackModels: ['litellm_proxy/dgmarket-backup', 'litellm_proxy/dgmarket-local'],
  models: [{ model: 'litellm_proxy/dgmarket-default', role: 'primary', ready: true, reason: '' }], maxUploadMb: 25, schemaFields: 72, scriptNames: SCRIPT_NAMES, startedAt: iso(-0.01) };
export const assistantResult = {
  result_id: '9f1c2d3e4b5a69788796a5b4c3d2e1f0', status: 'valid', schema_valid: true, schema_errors: [], field_count: 72, schema_field_count: 72,
  record: { notice_url: 'https://www.find-tender.service.gov.uk/Notice/000123-2026', script_name: 'gb_findtenserv_spn', notice_title: 'Provision of Cleaning Services',
    notice_no: '000123-2026', currency: 'GBP', est_amount: 3400000, cpvs: [{ cpv_code: '90910000' }], customer_details: [{ org_name: 'Leeds Teaching Hospitals NHS Trust' }] },
  review_reasons: [], notes: [], ai_fields: ['notice_summary_english'], attachment: { status: 'not_required', detail: '' },
  usage: { calls: 1, cached_calls: 0, input_tokens: 5200, output_tokens: 410, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.0021, cost_estimated: true, failed_calls: 0, models: ['litellm_proxy/dgmarket-default'] },
  mode: 'litellm', script_name: 'gb_findtenserv_spn', notice_url: 'https://www.find-tender.service.gov.uk/Notice/000123-2026', elapsed_s: 4.2,
  documents: null, document_fields: [], timings: {}, truncated_fields: [] };
const assistantStream = [
  ['user_message', { id: 'u1', attachments: [] }],
  ['stage', { stage: 'rules', label: 'Running the engine rules' }],
  ['result', { result: { ...assistantResult, result_id: 'aa11bb22cc33dd44ee55ff6677889900', status: 'review', review_reasons: [{ field: 'cpvs', reason: 'cpv_needs_classification', detail: '' }] } }],
  ['token', { text: 'Extracted **1 tender** - it needs review. ' }],
  ['token', { text: 'Which source is this notice from?' }],
  ['question', { question: { fields: ['script_name'], upload_id: '', text: 'Which source is this notice from?', options: [{ value: 'in_ireps_spn', label: 'IREPS (India) · tender notice' }] } }],
  ['assistant_message', { id: 'a1', title: 'Brake blocks tender' }],
  ['done', {}],
].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');

export function routes(url, { preferences } = {}) {
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/auth/me') return { user: { ...user, preferences: preferences ?? user.preferences }, restrictions: { mfaSetupRequired: false, mustChangePassword: false }, session: { id: 'sid', expiresAt: iso(0.01) } };
  if (p === '/dashboard/stats') return { totalTenders: 566, validated: 403, approved: 12, review: 162, rejected: 1, queuedRuns: 1, runningRuns: 1, pendingRuns: 2, completedRuns: 9, failedRuns: 1, processedRecords: 2268, failedRecords: 2, pendingRecords: 284, duplicateRecords: 252, newThisWeek: 140, newPreviousWeek: 96, closingThisWeek: 18, attachmentIssues: 19, validationRate: 71.2 };
  if (p === '/dashboard/charts') return { range: '30d', granularity: 'day', throughput: buckets, tendersCreated: buckets, statusSplit: [{ status: 'valid', count: 391 }, { status: 'approved', count: 12 }, { status: 'review', count: 162 }, { status: 'rejected', count: 1 }],
    bySource: sources.map((s) => ({ id: s.id, source: s.displayName, family: s.family, validated: s.stats.validated, review: s.stats.review, rejected: s.id === 2 ? 1 : 0, total: s.stats.tenders })),
    reviewReasons: [{ reason: 'needs_translation', count: 105 }, { reason: 'cpv_needs_classification', count: 117 }, { reason: 'value_not_on_page_and_boq_unavailable', count: 19 }, { reason: 'schema_violation', count: 1 }].sort((a, b) => b.count - a.count),
    attachments: [{ status: 'cached', count: 49 }, { status: 'archived', count: 19 }] };
  if (p === '/dashboard/recent-tenders') return { data: tenders.slice(0, 6) };
  if (p === '/dashboard/recent-runs') return { data: runs.slice(0, 3) };
  if (p === '/dashboard/recent-documents') return { data: documents };
  if (p === '/tenders') return paged(url.searchParams.get('status') === 'validated' ? tenders.filter((t) => ['valid', 'approved'].includes(t.status)) : tenders, url);
  if (/^\/tenders\/\d+$/.test(p)) return tenderDetail;
  if (/^\/tenders\/\d+\/notice-text$/.test(p)) return { text: '<table><tr><td>Tender No</td><td>04261006</td></tr><tr><td>Name of Work</td><td>Supply of Brake Blocks</td></tr></table>', length: 120, mode: 'reconstruct' };
  if (/^\/tenders\/\d+\/history$/.test(p)) return { data: [{ id: 1, action: 'edit', field: 'cpvs', oldValue: [{ cpv_code: '34940000' }], newValue: [{ cpv_code: '34947000' }], comment: 'From the NIT schedule', by: 'Rohan Mehta', at: iso(-0.1) }, { id: 2, action: 'create', field: null, by: 'PRISM pipeline', at: iso(-1), comment: 'Extracted in run #12' }] };
  if (/^\/tenders\/\d+\/(comments|annotations)$/.test(p)) return { data: [] };
  if (p === '/validation/review') return { ...paged(reviewQueue, url), meta: { ...paged(reviewQueue, url).meta, reasons: [{ reason: 'cpv_needs_classification', count: 117 }, { reason: 'needs_translation', count: 105 }, { reason: 'value_not_on_page_and_boq_unavailable', count: 19 }], assignedToMe: 4 } };
  if (p === '/documents') return paged(documents, url);
  if (/^\/documents\/\d+$/.test(p)) return { ...documents[0], ledger: { valid: 5, review: 45 }, runs: [{ id: 13, type: 'extract', status: 'completed', total: 630, valid: 405, review: 162, failed: 0, createdAt: iso(-1), completedAt: iso(-1) }], inspection: null, manifestSize: 0 };
  if (/^\/documents\/\d+\/records$/.test(p)) return paged(Array.from({ length: 12 }, (_, i) => ({ id: i + 1, index: i, scriptName: 'eu_tedeuropa_ca', noticeUrl: `https://ted.europa.eu/notice/${i}`, status: i % 5 ? 'review' : 'valid', tenderId: 1000 + i, error: null, noticeTextLength: 9000, lastRunId: 13 })), url);
  if (p === '/extraction/runs') return paged(runs, url);
  if (/^\/extraction\/runs\/\d+$/.test(p)) return { ...runs[1], reconciliation: { counts: runs[1].counts, total: 630, invariantOk: true, expected: 640, expectedGap: 10, manifestSize: 12, missingCount: 2, missing: ['https://ted.europa.eu/notice/00057001-2026', 'https://ted.europa.eu/notice/00057002-2026'] }, documentList: [], retries: [], active: false };
  if (/^\/extraction\/runs\/\d+\/items$/.test(p)) return paged(tenders.map((t, i) => ({ rawRecordId: i + 1, outcome: t.status === 'approved' ? 'valid' : t.status === 'rejected' ? 'failed' : t.status, error: t.status === 'rejected' ? 'KeyError: lot_details' : null, durationMs: 120 + i, index: i, scriptName: t.scriptName, noticeUrl: 'https://x', tenderId: t.id, title: t.title, document: { id: 21, name: documents[0].name } })), url);
  if (p === '/sources') return { data: sources };
  if (/^\/sources\/\d+$/.test(p)) return { ...sources[1], reviewReasons: [{ reason: 'value_not_on_page_and_boq_unavailable', count: 19 }], attachmentStatuses: [{ status: 'archived', count: 19 }, { status: 'cached', count: 24 }] };
  if (/^\/sources\/\d+\/health-history$/.test(p)) return { data: [{ CheckedAt: iso(-0.2), Ok: true, HttpStatus: 200, LatencyMs: 4810, Error: null }] };
  if (p === '/reports/summary') return { period: {}, totals: { total: 566, validated: 403, autoValid: 391, approved: 12, review: 162, rejected: 1, corrected: 23, validationRate: 71.2 },
    runs: { total: 11, completed: 9, completedWithErrors: 1, failed: 1, cancelled: 0, recordsProcessed: 2268, recordsFailed: 2, duplicates: 252, unchanged: 400, avgSeconds: 262, totalSeconds: 2880, successRate: 90.9, recordsPerMinute: 47.3 },
    bySource: sources.map((s) => ({ Id: s.id, DisplayName: s.displayName, total: s.stats.tenders, autoValid: s.stats.validated - 2, approved: 2, review: s.stats.review, rejected: 0, validatedRate: s.stats.validatedRate, avgOpenIssues: 1.4 })),
    monthly: [{ month: '2026-09', total: 120, validated: 90, review: 29, rejected: 1 }, { month: '2026-10', total: 180, validated: 130, review: 50, rejected: 0 }, { month: '2026-11', total: 266, validated: 183, review: 83, rejected: 0 }],
    reviewReasons: [{ Reason: 'cpv_needs_classification', tenders: 117, resolved: 20, occurrences: 117 }, { Reason: 'needs_translation', tenders: 105, resolved: 10, occurrences: 105 }],
    failures: { records: [{ error: 'KeyError: lot_details', records: 2 }], runs: [{ Id: 11, RunType: 'extract', Status: 'failed', error: 'cannot start the extraction runtime', CreatedAt: iso(-2) }], attachments: [{ source: 'Mahatenders (Maharashtra, IN)', status: 'archived', count: 19 }] } };
  if (p === '/notifications') return { data: [{ id: 1, type: 'run.finished', severity: 'success', title: 'Run #13 completed', message: '405 valid, 162 review, 0 failed', link: '/pipeline/runs/13', isRead: false, createdAt: iso(-0.05) },
    { id: 2, type: 'tender.assigned', severity: 'info', title: 'TND-001000 was assigned to you', message: 'By Rohan Mehta', link: '/tenders/1000', isRead: true, createdAt: iso(-0.3) }], meta: { unread: 1 } };
  if (p === '/presence') return { viewers: [], data: [] };
  if (p === '/users') return paged([{ id: 1, email: user.email, fullName: user.fullName, role: 'Admin', isActive: true, mfaEnabled: true, mustChangePassword: false, lockedUntil: null, lastLoginAt: iso(-0.01), createdAt: iso(-30) },
    { id: 2, email: 'rohan@prism.local', fullName: 'Rohan Mehta', role: 'Reviewer', isActive: true, mfaEnabled: false, mustChangePassword: false, lockedUntil: null, lastLoginAt: iso(-0.2), createdAt: iso(-20) },
    { id: 3, email: 'claire@prism.local', fullName: 'Claire Dubois', role: 'Viewer', isActive: true, mfaEnabled: false, mustChangePassword: true, lockedUntil: iso(0.01), lastLoginAt: null, createdAt: iso(-2) }], url);
  if (p === '/users/directory') return { data: [{ id: 1, fullName: user.fullName, email: user.email, role: 'Admin' }, { id: 2, fullName: 'Rohan Mehta', email: 'rohan@prism.local', role: 'Reviewer' }] };
  if (p === '/auth/sessions') return { data: [{ id: 'sid', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131', ip: '127.0.0.1', startedAt: iso(-1), lastUsedAt: iso(0), expiresAt: iso(6), current: true }] };
  if (p === '/me/preferences') return user.preferences;
  if (p === '/views') return { data: [] };
  if (p === '/watchlist') return { data: tenders.filter((t) => t.watched).map((t) => ({ Id: t.id, Title: t.title, OrganizationName: t.organization, NoticeNo: t.reference, NoticeDeadline: t.closingAt, IsDeadlineAssumed: t.isDeadlineAssumed, Status: t.status, EstAmount: t.estimatedValue, Currency: t.currency, SourceName: t.source.name, WatchedAt: iso(-2) })) };
  if (p === '/calendar') return { data: tenders.map((t) => ({ Id: t.id, Title: t.title, OrganizationName: t.organization, NoticeDeadline: t.closingAt, IsDeadlineAssumed: t.isDeadlineAssumed, Status: t.status, SourceName: t.source.name, SourceId: t.source.id, Watched: t.watched })) };
  if (p === '/glossary') return { data: [{ id: 1, languageCode: 'FR', sourceTerm: 'marché public', englishTerm: 'public contract', doNotTranslate: false, note: null }, { id: 2, languageCode: 'FR', sourceTerm: 'BOAMP', englishTerm: null, doNotTranslate: true, note: 'Bulletin name' }] };
  if (p === '/system/health') return { version: '1.0.0', uptimeSeconds: 7200, node: 'v26', database: { ok: true, latencyMs: 3, database: 'Prism', version: 'Microsoft SQL Server 2025 (RTM) Express Edition' },
    runtime: { ok: true, python: '3.12.10', engine_version: '0.1.0', extractors: ['eu_tedeuropa', 'fr_marcheson', 'gb_findtenserv', 'in_ireps', 'in_mahatenders'] }, storage: { ok: true, root: 'C:\\PrismData' },
    orchestrator: { activeRuns: [14], maxConcurrent: 1 }, realtimeConnections: 3, security: {}, ai: { provider: 'litellm', enabled: true, setting: true, assistant: { state: 'ready', mode: 'litellm', aiMode: 'litellm', model: assistantStatus.model, fallbackModels: assistantStatus.fallbackModels, models: assistantStatus.models, gateway: assistantStatus.gateway, error: null }, reason: 'Rules-only mode. External AI needs client approval, an approved provider (AI_PROVIDER) and the admin setting.' }, ocr: { enabled: false, available: false } };
  if (p === '/settings') return { data: [{ key: 'ai.enabled', value: false, description: 'External AI provider (requires approval)', editable: true }, { key: 'pipeline.workerThreads', value: 4, description: 'Parallel download threads per run', editable: true }] };
  if (p === '/audit-log') return paged([{ id: 1, action: 'auth.login', outcome: 'success', entityType: 'user', entityId: '1', details: null, ip: '127.0.0.1', createdAt: iso(-0.01), user: { id: 1, fullName: user.fullName } },
    { id: 2, action: 'access.denied', outcome: 'denied', entityType: null, entityId: null, details: { path: '/api/v1/users' }, ip: '127.0.0.1', createdAt: iso(-0.2), user: { id: 3, fullName: 'Claire Dubois' } }], url);
  if (p === '/assistant/status') return assistantStatus;
  if (p === '/assistant/chats') return { data: [{ id: 'c0ffee00c0ffee00c0ffee00c0ffee00', title: 'IREPS brake blocks', created_at: iso(-1), updated_at: iso(-1) }] };
  if (/^\/assistant\/chats\/\w+$/.test(p)) return { id: p.split('/').pop(), title: 'IREPS brake blocks', messages: [], busy: false };
  if (p === '/search') return { tenders: tenders.slice(0, 3).map((t) => ({ Id: t.id, Title: t.title, NoticeNo: t.reference, Status: t.status, SourceName: t.source.name })), runs: [], sources: [], documents: [] };
  return null;
}

/**
 * Installs the fixture API on a Playwright page (including the SSE stream).
 * `outage()` may return a problem body; while it does, every route answers 503 with it
 * (simulates the API running without SQL Server).
 */
export async function installMockApi(page, { anonymous = false, preferences, outage, role } = {}) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const down = outage?.();
    if (down) {
      return route.fulfill({ status: 503, contentType: 'application/problem+json', headers: { 'Retry-After': '10' }, body: JSON.stringify({ status: 503, ...down }) });
    }
    if (url.pathname === '/api/v1/events') {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' },
        body: `event: hello\ndata: {"connectionId":"00000000-0000-4000-8000-000000000001"}\n\nevent: presence\ndata: {"entries":[{"key":"2:t1","tabId":"t1","userId":2,"name":"Rohan Mehta","role":"Reviewer","path":"/tenders/1000","title":"TND-001000 · Supply of Brake Blocks","entityType":"tender","entityId":"1000","editing":true,"since":"${iso(-0.01)}"}]}\n\n` });
    }
    if (/\/attachments\/\d+\/file$/.test(url.pathname)) {
      const dir = path.join(process.env.ENGINE_HOME ?? path.join(os.homedir(), 'OneDrive', 'Desktop', 'DG Market Extraction'), 'data', 'downloads');
      const pdf = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.pdf')) : null;
      if (!pdf) return route.fulfill({ status: 404, contentType: 'application/problem+json', body: '{"status":404,"code":"ATTACHMENT_FILE_NOT_AVAILABLE"}' });
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: fs.readFileSync(path.join(dir, pdf)) });
    }
    if (anonymous && url.pathname === '/api/v1/auth/me') {
      return route.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify({ status: 401, code: 'UNAUTHENTICATED', detail: 'Authentication is required.' }) });
    }
    if (role && url.pathname === '/api/v1/auth/me') {
      const me = routes(url, { preferences });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...me, user: { ...me.user, role } }) });
    }
    if (url.pathname.startsWith('/api/v1/assistant/') && role === 'Viewer') {
      return route.fulfill({ status: 403, contentType: 'application/problem+json', body: JSON.stringify({ status: 403, code: 'FORBIDDEN', detail: 'You do not have permission to perform this action.' }) });
    }
    const method = route.request().method();
    if (method === 'POST' && url.pathname === '/api/v1/assistant/extract') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(assistantResult) });
    }
    if (method === 'POST' && url.pathname === '/api/v1/assistant/chats') {
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'feedface00feedface00feedface0000', title: 'New chat', created_at: iso(0), updated_at: iso(0) }) });
    }
    if (method === 'POST' && /\/assistant\/chats\/\w+\/messages$/.test(url.pathname)) {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: assistantStream });
    }
    if (method === 'GET' && /\/assistant\/results\/\w+\/download$/.test(url.pathname)) {
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Content-Disposition': 'attachment; filename="gb_findtenserv_spn_valid_9f1c2d3e.json"' }, body: JSON.stringify(assistantResult.record) });
    }
    if (route.request().method() !== 'GET') return route.fulfill({ status: 204 });
    const body = routes(url, { preferences });
    if (body === null) return route.fulfill({ status: 404, contentType: 'application/problem+json', body: JSON.stringify({ status: 404, code: 'ROUTE_NOT_FOUND', detail: url.pathname }) });
    const headers = /^\/api\/v1\/tenders\/\d+$/.test(url.pathname) ? { ETag: '"AAAAAAAAB9E"' } : {};
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
}
