/** Helpers for the DGMarket AI assistant (ported from the DGMarket AI app). */

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatTokens(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0);
}

export function formatCost(usd) {
  if (!usd) return '$0.00';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/** History grouping: Today / Yesterday / Previous 7 days / Previous 30 days / Older. */
export function groupChats(chats, now = new Date()) {
  if (!chats.length) return [];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const buckets = [
    ['Today', (t) => t >= startOfToday],
    ['Yesterday', (t) => t >= startOfToday - day],
    ['Previous 7 days', (t) => t >= startOfToday - 7 * day],
    ['Previous 30 days', (t) => t >= startOfToday - 30 * day],
    ['Older', () => true],
  ];
  const groups = buckets.map(([label]) => ({ label, chats: [] }));
  for (const chat of chats) {
    const t = new Date(chat.updated_at).getTime();
    groups[buckets.findIndex(([, test]) => test(t))].chats.push(chat);
  }
  return groups.filter((g) => g.chats.length);
}

const PASTE_MIN = 2000;
const isJson = (text) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** Long pasted HTML / JSON is shown as a chip instead of a wall of text (the full text is still sent). */
export function describePaste(text) {
  const trimmed = text.trim();
  if (trimmed.length < PASTE_MIN) return { instruction: text, pasted: null, kind: '' };
  if (/^[[{]/.test(trimmed)) return { instruction: '', pasted: trimmed, kind: 'JSON' };
  const brace = trimmed.search(/[[{]\s*["{]/);
  if (brace !== -1 && brace <= 600 && isJson(trimmed.slice(brace))) {
    return { instruction: trimmed.slice(0, brace).trim(), pasted: trimmed.slice(brace), kind: 'JSON' };
  }
  const tag = trimmed.search(/<[a-zA-Z!]/);
  if (tag !== -1) return { instruction: trimmed.slice(0, tag).trim().slice(0, 600), pasted: trimmed.slice(tag), kind: 'HTML' };
  const [first, ...rest] = trimmed.split('\n');
  if (first.length <= 200 && /\b(extract|process|generate|convert|json|fields?|parse|fill)\b/i.test(first)) {
    return { instruction: first, pasted: rest.join('\n'), kind: 'text' };
  }
  return { instruction: '', pasted: trimmed, kind: 'text' };
}

/** Engine AI-field names -> JSON viewer paths ("lot_details[0].x" -> "lot_details.0.x"). */
export function aiPathSet(aiFields = []) {
  const paths = new Set();
  for (const field of aiFields) {
    const normalised = field.replace(/\[(\d+)\]/g, '.$1');
    if (normalised.startsWith('customer_details.') && !/^customer_details\.\d+\./.test(normalised)) {
      paths.add(normalised.replace(/^customer_details\./, 'customer_details.0.'));
    } else {
      paths.add(normalised);
    }
  }
  return paths;
}

/** "gemini: 2 calls · 12.0k in / 800 out · $0.06", or "No AI cost". */
export function usageSummary(usage, mode) {
  if (!usage || (!usage.calls && !usage.cached_calls && !usage.failed_calls)) return 'No AI cost';
  const who = mode === 'claude' ? 'Claude' : usage.models?.length ? usage.models.join(' → ') : 'AI';
  const calls = `${usage.calls} call${usage.calls === 1 ? '' : 's'}`;
  const extra = [usage.cached_calls ? `+${usage.cached_calls} cached` : '', usage.failed_calls ? `${usage.failed_calls} failed` : '']
    .filter(Boolean).join(', ');
  const cost = usage.cost_estimated === false ? `≥ ${formatCost(usage.cost_usd)} (some prices unknown)` : formatCost(usage.cost_usd);
  return `${who}: ${calls}${extra ? ` (${extra})` : ''} · ${formatTokens(usage.input_tokens)} in / ${formatTokens(usage.output_tokens)} out · ${cost}`;
}

export const MODE_LABEL = {
  claude: 'Claude',
  litellm: 'LiteLLM Gateway',
  rules: 'Rules-only',
  mock: 'Demo (mock AI)',
  fallback: 'Built-in assistant',
};

export const UPLOAD_EXTENSIONS = ['.html', '.htm', '.txt', '.xml', '.json', '.jsonl', '.pdf', '.docx', '.xlsx', '.zip',
  '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.csv', '.md'];

/** Composer check: type and size. Returns an error message or null. */
export function acceptFile(file, maxMb) {
  const name = file.name.toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : ''; // no extension (notice_text, script_name...) is sniffed by the server
  if (ext && !UPLOAD_EXTENSIONS.includes(ext)) return `${file.name}: upload HTML, text, JSON, PDF, Word/Excel, an image or a ZIP archive`;
  if (file.size > maxMb * 1024 * 1024) return `${file.name} is larger than ${maxMb} MB`;
  if (file.size === 0) return `${file.name} is empty`;
  return null;
}

export const displayTitle = (title) => (!title || title === 'New chat' ? 'Untitled chat' : title);

export const REASON_TEXT = {
  needs_translation: 'English title/summary need the AI translation step',
  cpv_needs_classification: 'No CPV at source - a broad default was written',
  cpv_category_unmapped: 'Source category has no CPV mapping - a broad default was written',
  cpv_by_ai: 'CPV codes chosen by the AI model - check them',
  schema_violation: 'Fails the DGMarket JSON schema',
  llm_unavailable: 'The AI step could not run (all configured models failed or none is available)',
  ai_value_without_evidence: 'AI value rejected: not supported by the notice text',
  demo_mode_no_real_ai: 'Demo mode - no real AI ran',
  unknown_source: 'No rule set for this source',
  extractor_error: 'The rules engine hit an error on this page',
  nit_pdf_unavailable: 'The NIT PDF attachment could not be read',
  attachment_blocked: 'A critical attachment is behind a CAPTCHA, bot check or firewall',
  attachment_archived: 'A critical attachment is in archive storage - restore it, then re-run',
  attachment_download_failed: 'A critical attachment could not be downloaded',
  attachment_missing: 'This source normally provides a document that the scraper did not attach',
  ocr_low_confidence: 'A scanned attachment was read with low OCR confidence - check the values',
  deadline_changed_by_corrigendum: 'A corrigendum states a different submission deadline',
  translation_not_english: 'The translation is not in English',
  translation_numbers_changed: 'The translation lost or changed numbers from the original',
  translation_incomplete: 'The translation is much shorter than the original',
  translation_missing: 'The English field is a copy of the original text',
  documents_step_error: 'The attachment step failed',
  value_not_published: 'The portal does not publish an estimated value',
};

const SOURCE_LABEL = {
  eu_tedeuropa: 'TED (EU)', fr_marcheson: 'Marchés Online (FR)', gb_findtenserv: 'Find a Tender (UK)',
  in_ireps: 'IREPS (India)', in_mahatenders: 'Mahatenders (India)',
};
const KIND_LABEL = { spn: 'tender notice', ca: 'contract award', amd: 'amendment' };

/** "in_ireps_spn" -> "IREPS (India) · tender notice" (same labels as the assistant's own chips). */
export function scriptLabel(name) {
  const cut = name.lastIndexOf('_');
  const family = name.slice(0, cut);
  const kind = name.slice(cut + 1);
  return `${SOURCE_LABEL[family] ?? family} · ${KIND_LABEL[kind] ?? kind}`;
}

/**
 * Normalises the attachments box: a JSON list of scraper attachment objects, or one URL per line.
 * Returns `{ value }` or `{ error }`.
 */
export function parseAttachments(text) {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return { value: [] };
  if (trimmed.startsWith('[')) {
    try {
      const list = JSON.parse(trimmed);
      if (!Array.isArray(list)) return { error: 'Use a JSON list, e.g. [{"external_url": "https://…"}]' };
      const value = list.map((item) => (typeof item === 'string' ? { external_url: item } : item));
      if (value.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        return { error: 'Each attachment must be an object or a URL.' };
      }
      return { value };
    } catch {
      return { error: 'This is not valid JSON.' };
    }
  }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bad = lines.find((l) => !/^https?:\/\/\S+$/i.test(l));
  if (bad) return { error: `"${bad.slice(0, 60)}" is not a URL. Use one http(s) URL per line, or a JSON list.` };
  return { value: lines.map((url) => ({ external_url: url, file_name: decodeURIComponent(url.split('/').pop() || 'attachment') })) };
}

/** The current time as ISO 8601 (UTC), for the crawled_at "Now" button. */
export const nowIso = (date = new Date()) => `${date.toISOString().slice(0, 19)}Z`;

/** A scraper export (array, JSON Lines or {data|records|items: [...]}) -> its records. */
export function scraperRecords(text, filename = '') {
  const trimmed = text.trim();
  if (filename.toLowerCase().endsWith('.jsonl')) {
    return trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  }
  const parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) return parsed;
  for (const key of ['data', 'records', 'items', 'results', 'notices', 'tenders', 'rows']) {
    if (Array.isArray(parsed?.[key])) return parsed[key];
  }
  return [parsed];
}

/** One scraper record -> the five form inputs (attachments as pretty JSON). */
export function recordToInputs(record) {
  return {
    notice_text: String(record.notice_text ?? record.html ?? record.content ?? record.body ?? ''),
    notice_url: String(record.notice_url ?? record.url ?? record.link ?? ''),
    attachments: Array.isArray(record.attachments) && record.attachments.length ? JSON.stringify(record.attachments, null, 2) : '',
    script_name: String(record.script_name ?? record.script ?? record.spider ?? ''),
    // kept as written: the assistant reads ISO, day-first, "30 Jan 2026" and epoch formats itself
    crawled_at: String(record.crawled_at ?? record.scraped_at ?? record.timestamp ?? ''),
  };
}
