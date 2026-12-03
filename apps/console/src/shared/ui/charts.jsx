/**
 * Charts (dataviz method): form chosen by the data's job, validated colour tokens
 * (--viz-*, light & dark validated separately), thin marks, 2px surface gaps, hairline
 * recessive grid, legend for >= 2 series, hover tooltips, and a table view for every chart.
 */
import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Table2, BarChart3 } from 'lucide-react';
import { cn, formatNumber } from '../lib/format.js';
import { useMediaQuery } from '../hooks/index.js';
import { EmptyState, Skeleton } from './feedback.jsx';

const TOKENS = ['--viz-valid', '--viz-approved', '--viz-review', '--viz-rejected', '--viz-neutral', '--viz-series', '--viz-grid', '--viz-axis', '--surface', '--text', '--text-3'];

/** Resolves the CSS colour tokens (SVG attributes cannot use var()); re-resolves on theme change. */
export function useVizColors() {
  const read = () => {
    const style = getComputedStyle(document.documentElement);
    return Object.fromEntries(TOKENS.map((t) => [t.replace(/^--/, ''), style.getPropertyValue(t).trim()]));
  };
  const [colors, setColors] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setColors(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => observer.disconnect();
  }, []);
  return colors;
}

export function ChartCard({ title, subtitle, actions, legend, table, children, loading, empty, className, height = 260 }) {
  const [view, setView] = useState('chart');
  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-border bg-surface shadow-card', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-fg-3">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {actions}
          {table && (
            <button type="button" onClick={() => setView(view === 'chart' ? 'table' : 'chart')} aria-pressed={view === 'table'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-fg-3 hover:bg-surface-2 hover:text-fg">
              {view === 'chart' ? <Table2 className="size-3.5" /> : <BarChart3 className="size-3.5" />}
              {view === 'chart' ? 'Table' : 'Chart'}
            </button>
          )}
        </div>
      </div>
      {legend && view === 'chart' && <div className="px-4 pt-3 sm:px-5">{legend}</div>}
      <div className="flex-1 px-2 pt-2 pb-3 sm:px-3" style={{ minHeight: height }}>
        {loading ? <Skeleton className="mx-2 h-[calc(100%-0.5rem)] min-h-40 rounded-lg" />
          : empty ? <EmptyState title="No data in this period" description="Run an extraction to see activity here." />
            : view === 'table' && table ? <div className="max-h-[22rem] overflow-auto px-2">{table}</div> : children}
      </div>
    </section>
  );
}

export function Legend({ items }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-fg-2">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: item.color }} aria-hidden />
          {item.label}
          {item.value !== undefined && <span className="font-semibold text-fg tabular">{formatNumber(item.value)}</span>}
        </li>
      ))}
    </ul>
  );
}

function TooltipCard({ active, payload, label, labelFormatter, series }) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((sum, p) => sum + (Number(p.value) || 0), 0);
  return (
    <div className="min-w-40 rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="mb-1.5 font-semibold text-fg">{labelFormatter ? labelFormatter(label) : label}</p>
      {[...payload].reverse().map((p) => (
        <p key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5 text-fg-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: p.color }} aria-hidden />
            {series?.find((s) => s.key === p.dataKey)?.label ?? p.name}
          </span>
          <span className="font-semibold text-fg tabular">{formatNumber(p.value, { compactAbove: 1e9 })}</span>
        </p>
      ))}
      {payload.length > 1 && <p className="mt-1 flex justify-between border-t border-border pt-1 text-fg-3"><span>Total</span><span className="tabular">{formatNumber(total, { compactAbove: 1e9 })}</span></p>}
    </div>
  );
}

const axisProps = (c) => ({ axisLine: false, tickLine: false, tick: { fill: c['viz-axis'], fontSize: 11 }, tickMargin: 6 });

/** Change over time across a few states: stacked columns with 2px surface gaps. */
export function StackedColumns({ data, series, xKey = 'bucket', xFormatter, height = 240 }) {
  const c = useVizColors();
  const narrow = useMediaQuery('(max-width: 640px)');
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barCategoryGap={data.length > 20 ? '18%' : '32%'}>
        <CartesianGrid vertical={false} stroke={c['viz-grid']} strokeWidth={1} />
        <XAxis dataKey={xKey} {...axisProps(c)} tickFormatter={xFormatter} interval="preserveStartEnd" minTickGap={narrow ? 24 : 12} />
        <YAxis {...axisProps(c)} allowDecimals={false} width={44} tickFormatter={(v) => formatNumber(v)} />
        <Tooltip cursor={{ fill: c['viz-grid'], opacity: 0.6 }} content={<TooltipCard labelFormatter={xFormatter} series={series} />} />
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={c[s.token.replace('--', '')]} maxBarSize={28}
            stroke={c.surface} strokeWidth={2} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Several wholes on one shared axis (per source), split by state: horizontal stacked bars. */
export function HorizontalStackedBars({ data, series, yKey, height }) {
  const c = useVizColors();
  const rowHeight = 40;
  return (
    <ResponsiveContainer width="100%" height={height ?? Math.max(160, data.length * rowHeight + 40)}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }} barCategoryGap="30%">
        <CartesianGrid horizontal={false} stroke={c['viz-grid']} />
        <XAxis type="number" {...axisProps(c)} allowDecimals={false} tickFormatter={(v) => formatNumber(v)} />
        <YAxis type="category" dataKey={yKey} {...axisProps(c)} width={150} tick={{ fill: c['viz-axis'], fontSize: 11 }} />
        <Tooltip cursor={{ fill: c['viz-grid'], opacity: 0.6 }} content={<TooltipCard series={series} />} />
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={c[s.token.replace('--', '')]} maxBarSize={18}
            stroke={c.surface} strokeWidth={2} radius={i === series.length - 1 ? [0, 4, 4, 0] : 0} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A single trend: area in the series hue with a crosshair tooltip. */
export function TrendArea({ data, dataKey, label, xKey = 'bucket', xFormatter, height = 240 }) {
  const c = useVizColors();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={c['viz-series']} stopOpacity={0.22} />
            <stop offset="100%" stopColor={c['viz-series']} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={c['viz-grid']} />
        <XAxis dataKey={xKey} {...axisProps(c)} tickFormatter={xFormatter} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...axisProps(c)} allowDecimals={false} width={44} tickFormatter={(v) => formatNumber(v)} />
        <Tooltip cursor={{ stroke: c['viz-axis'], strokeWidth: 1 }} content={<TooltipCard labelFormatter={xFormatter} series={[{ key: dataKey, label }]} />} />
        <Area type="monotone" dataKey={dataKey} name={label} stroke={c['viz-series']} strokeWidth={2} fill="url(#trend-fill)"
          activeDot={{ r: 4, stroke: c.surface, strokeWidth: 2 }} dot={false} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The ink (near-black or white) with the higher contrast on a filled segment. */
export function readableInk(hex) {
  const l = luminance(hex);
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / (luminance('#0b1120') + 0.05);
  return onWhite >= onDark ? '#ffffff' : '#0b1120';
}

/** One whole split into <= 6 parts, read at a glance: tall segmented bar + legend (not a donut). */
export function SegmentedBar({ parts, total }) {
  const sum = total ?? parts.reduce((a, p) => a + p.value, 0);
  const [hover, setHover] = useState(null);
  if (!sum) return <EmptyState title="No tenders yet" description="Results appear after the first extraction run." className="py-6" />;
  return (
    <div>
      <div className="flex h-14 w-full gap-[2px]" role="img" aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(', ')}>
        {parts.filter((p) => p.value > 0).map((p, i, visible) => {
          const pct = (p.value / sum) * 100;
          return (
            <div key={p.label} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)}
              className={cn('relative flex items-center justify-center overflow-hidden text-xs font-semibold transition-opacity',
                i === 0 && 'rounded-l-lg', i === visible.length - 1 && 'rounded-r-lg', hover && hover !== p && 'opacity-60')}
              style={{ width: `${pct}%`, background: p.color, color: readableInk(p.color) }}>
              {pct >= 9 && <span className="tabular">{Math.round(pct)}%</span>}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex min-h-5 flex-wrap items-center justify-between gap-2">
        <Legend items={parts.map((p) => ({ label: p.label, color: p.color, value: p.value }))} />
        {hover && <p className="text-xs text-fg-3">{hover.label}: <span className="font-semibold text-fg">{Math.round((hover.value / sum) * 1000) / 10}%</span></p>}
      </div>
    </div>
  );
}

/** Ranked parts with exact comparison: a meter list (name, bar, figure), one hue. */
export function RankedBars({ items, formatLabel = (x) => x, onSelect }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <EmptyState title="Nothing to rank" className="py-6" />;
  return (
    <ul className="space-y-2.5">
      {items.map((item) => {
        const Tag = onSelect ? 'button' : 'div';
        return (
          <li key={item.key}>
            <Tag type={onSelect ? 'button' : undefined} onClick={onSelect ? () => onSelect(item) : undefined}
              className={cn('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-left sm:grid-cols-[minmax(8rem,14rem)_minmax(0,1fr)_3rem]', onSelect && 'rounded-md hover:bg-surface-2/60')}>
              <span className="truncate text-xs text-fg-2" title={formatLabel(item.key)}>{formatLabel(item.key)}</span>
              <span className="order-3 col-span-2 h-2 overflow-hidden rounded-full bg-surface-2 sm:order-none sm:col-span-1">
                <span className="block h-full rounded-full" style={{ width: `${(item.value / max) * 100}%`, background: 'var(--viz-series)' }} />
              </span>
              <span className="text-right text-xs font-semibold text-fg tabular">{formatNumber(item.value)}</span>
            </Tag>
          </li>
        );
      })}
    </ul>
  );
}

export function DataTableMini({ columns, rows }) {
  const head = useMemo(() => columns, [columns]);
  return (
    <table className="w-full text-xs">
      <thead>
        <tr>{head.map((c) => <th key={c.key} className={cn('border-b border-border py-2 text-left font-semibold text-fg-3', c.align === 'right' && 'text-right')}>{c.header}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>{head.map((c) => <td key={c.key} className={cn('border-b border-border py-1.5 text-fg-2', c.align === 'right' && 'text-right tabular')}>{c.render ? c.render(r) : r[c.key]}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
