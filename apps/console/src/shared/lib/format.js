/**
 * Formatting. Tender dates are portal wall-clock times stored as-is, so they are rendered
 * in UTC to show exactly what the portal published. System timestamps use local time.
 */
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('en');

export const cn = (...parts) => parts.flat().filter(Boolean).join(' ');

export function formatNumber(value, { compactAbove = 100_000 } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  return Math.abs(n) >= compactAbove ? compact.format(n) : integer.format(n);
}

export function formatMoney(value, currency) {
  if (value === null || value === undefined || Number(value) === 0) return '—';
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', {
      style: 'currency', currency: currency || 'EUR', maximumFractionDigits: Number(value) >= 1000 ? 0 : 2,
    }).format(Number(value));
  } catch {
    return `${integer.format(Number(value))} ${currency ?? ''}`.trim();
  }
}

/** Portal dates (published/closing): shown in UTC = the portal's own wall-clock time. */
export function formatPortalDate(value, { time = true } = {}) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

/** System timestamps (uploads, runs, audit): viewer's local time. */
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatRelative(value) {
  if (!value) return '—';
  const diff = (new Date(value).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const steps = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]];
  for (const [unit, seconds] of steps) {
    if (Math.abs(diff) >= seconds || unit === 'second') return rtf.format(Math.round(diff / seconds), unit);
  }
  return '—';
}

export function daysUntil(value) {
  if (!value) return null;
  return Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000);
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = Number(bytes);
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ${seconds % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const tenderCode = (id) => `TND-${String(id).padStart(6, '0')}`;

export const humanize = (value) => String(value ?? '').replace(/[_.]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
}
