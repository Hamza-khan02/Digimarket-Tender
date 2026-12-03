import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Check, Copy, Minus } from 'lucide-react';
import { cn, formatNumber, humanize } from '../lib/format.js';
import { ATTACHMENT_STATUS, DOCUMENT_STATUS, HEALTH_STATUS, OUTCOME, RUN_STATUS, TENDER_STATUS } from '../lib/status.js';
import { Badge } from './primitives.jsx';

const VOCABULARIES = { tender: TENDER_STATUS, run: RUN_STATUS, outcome: OUTCOME, document: DOCUMENT_STATUS, attachment: ATTACHMENT_STATUS, health: HEALTH_STATUS };

/** Status = icon + label + tone; never colour alone. */
export function StatusBadge({ kind = 'tender', value, className }) {
  const meta = VOCABULARIES[kind]?.[value] ?? { label: humanize(value), tone: 'neutral' };
  return <Badge tone={meta.tone} icon={meta.icon} spin={meta.spin} className={className}>{meta.label}</Badge>;
}

export function PageHeader({ title, description, actions, eyebrow, className }) {
  return (
    <div className={cn('flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-xs font-semibold tracking-wider text-accent-text uppercase">{eyebrow}</p>}
        <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-fg-3">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Stat tile: label · value (auto-compact) · optional delta vs a named period. */
export function StatCard({ label, value, icon: Icon, delta, deltaLabel, goodWhenUp = true, hint, onClick, tone = 'neutral', loading }) {
  const direction = !delta ? 0 : delta > 0 ? 1 : -1;
  const good = direction === 0 ? null : (direction > 0) === goodWhenUp;
  const DeltaIcon = direction > 0 ? ArrowUpRight : direction < 0 ? ArrowDownRight : Minus;
  const iconTone = { neutral: 'bg-surface-2 text-fg-3', accent: 'bg-accent-soft text-accent-text', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad' }[tone];
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick}
      className={cn('flex min-w-0 flex-col rounded-xl border border-border bg-surface p-4 text-left shadow-card transition-colors', onClick && 'hover:border-border-strong hover:bg-surface-2/40')}>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-medium text-fg-3 sm:text-sm">{label}</p>
        {Icon && <span className={cn('rounded-lg p-1.5', iconTone)}><Icon className="size-4" aria-hidden /></span>}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-fg sm:text-[1.7rem]">{loading ? <span className="inline-block h-7 w-16 animate-pulse rounded bg-surface-2" /> : formatNumber(value)}</p>
      {(delta !== undefined || hint) && (
        <p className="mt-1.5 flex items-center gap-1 truncate text-xs text-fg-3">
          {delta !== undefined && delta !== null && (
            <span className={cn('inline-flex items-center gap-0.5 font-medium', good === null ? 'text-fg-3' : good ? 'text-ok' : 'text-bad')}>
              <DeltaIcon className="size-3.5" aria-hidden />{delta > 0 ? '+' : ''}{formatNumber(delta)}
            </span>
          )}
          <span className="truncate">{deltaLabel ?? hint}</span>
        </p>
      )}
    </Tag>
  );
}

export function KeyValueGrid({ items, columns = 2, className }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', columns === 3 ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2', className)}>
      {items.filter(Boolean).map(({ label, value, mono, wide, highlight }) => (
        <div key={label} className={cn('min-w-0', wide && 'sm:col-span-2 lg:col-span-3', highlight && 'rounded-lg bg-warn-soft/60 p-2 ring-1 ring-warn/30')}>
          <dt className="text-xs font-medium text-fg-3">{label}</dt>
          <dd className={cn('mt-1 text-sm break-words text-fg', mono && 'font-mono text-xs')}>{value === null || value === undefined || value === '' ? <span className="text-fg-3">—</span> : value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Tabs({ tabs, value, onChange, className }) {
  return (
    <div className={cn('-mb-px flex gap-1 overflow-x-auto border-b border-border scrollbar-thin', className)} role="tablist">
      {tabs.filter(Boolean).map((tab) => (
        <button key={tab.value} type="button" role="tab" aria-selected={value === tab.value} onClick={() => onChange(tab.value)}
          className={cn('inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
            value === tab.value ? 'border-accent text-fg' : 'border-transparent text-fg-3 hover:text-fg')}>
          {tab.icon && <tab.icon className="size-4" aria-hidden />}
          {tab.label}
          {tab.count !== undefined && tab.count !== null && (
            <span className={cn('rounded-full px-1.5 text-[0.7rem] tabular', value === tab.value ? 'bg-accent-soft text-accent-text' : 'bg-surface-2 text-fg-3')}>{tab.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** The completeness ledger as one bar: every input record is accounted for. */
export function ReconciliationBar({ counts, total, showLegend = true }) {
  const parts = ['valid', 'review', 'failed', 'duplicate', 'unchanged', 'pending'].map((k) => ({ key: k, value: counts?.[k] ?? 0, meta: OUTCOME[k] }));
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-surface-3" role="img"
        aria-label={parts.map((p) => `${p.meta.label} ${p.value}`).join(', ')}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <div key={p.key} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.value / sum) * 100}%`, background: p.meta.viz,
            backgroundImage: p.key === 'pending' ? 'repeating-linear-gradient(45deg, transparent 0 3px, rgb(255 255 255 / 0.35) 3px 6px)' : undefined }}
            title={`${p.meta.label}: ${p.value}`} />
        ))}
      </div>
      {showLegend && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-fg-3">
          {parts.map((p) => (
            <li key={p.key} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: p.meta.viz }} aria-hidden />
              {p.meta.label} <span className="font-semibold text-fg tabular">{formatNumber(p.value)}</span>
            </li>
          ))}
          {total !== undefined && <li className="ml-auto text-fg-2">Total <span className="font-semibold text-fg tabular">{formatNumber(total)}</span></li>}
        </ul>
      )}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" aria-label={label} title={label} className="inline-flex size-7 items-center justify-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg"
      onClick={async () => { await navigator.clipboard.writeText(String(value)); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
      {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
    </button>
  );
}

/** Read-only JSON with collapsible nesting (escape-safe: React renders text only). */
export function JsonViewer({ value, depth = 0, name }) {
  const [open, setOpen] = useState(depth < 1);
  const isObj = value && typeof value === 'object';
  if (!isObj) {
    const color = typeof value === 'string' ? 'text-ok' : typeof value === 'number' ? 'text-info' : 'text-warn';
    return (
      <div className="font-mono text-xs leading-6">
        {name !== undefined && <span className="text-fg-3">{name}: </span>}
        <span className={cn(color, 'break-all')}>{JSON.stringify(value)}</span>
      </div>
    );
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value);
  return (
    <div className="font-mono text-xs leading-6">
      <button type="button" className="text-fg-3 hover:text-fg" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? '▾' : '▸'} {name !== undefined && <span>{name}: </span>}{Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}
      </button>
      {open && <div className="ml-4 border-l border-border pl-3">{entries.map(([k, v]) => <JsonViewer key={k} name={k} value={v} depth={depth + 1} />)}</div>}
    </div>
  );
}

export function FilterChip({ label, onRemove }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-fg-2">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remove filter ${label}`} className="rounded-full px-0.5 text-fg-3 hover:text-fg">×</button>
    </span>
  );
}
