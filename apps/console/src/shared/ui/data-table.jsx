/**
 * DataTable - server-driven sorting/pagination, row selection, sticky header,
 * column priorities (low-priority columns hide on tablets) and a card layout on phones.
 */
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { cn, formatNumber } from '../lib/format.js';
import { useMediaQuery } from '../hooks/index.js';
import { EmptyState, ErrorState, SkeletonRows } from './feedback.jsx';
import { Select } from './primitives.jsx';

const PRIORITY_CLASS = { 1: '', 2: 'hidden md:table-cell', 3: 'hidden lg:table-cell', 4: 'hidden xl:table-cell' };

export function DataTable({
  columns, rows, loading, error, onRetry, rowKey = (r) => r.id, sort, order, onSort, onRowClick,
  selectable = false, selected, onSelectedChange, empty, cardTitle, cardMeta, cardBadge, footer, caption, rowClassName,
}) {
  const isPhone = useMediaQuery('(max-width: 639px)');
  const allSelected = selectable && rows?.length > 0 && rows.every((r) => selected?.has(rowKey(r)));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allSelected) rows.forEach((r) => next.delete(rowKey(r)));
    else rows.forEach((r) => next.add(rowKey(r)));
    onSelectedChange(next);
  };
  const toggle = (key) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  };

  if (error) return <ErrorState problem={error} onRetry={onRetry} />;
  if (loading && !rows?.length) return <SkeletonRows rows={8} columns={Math.min(columns.length, 6)} />;
  if (!rows?.length) return empty ?? <EmptyState title="Nothing here yet" description="No records match the current filters." />;

  if (isPhone && cardTitle) {
    return (
      <div className={cn('divide-y divide-border', loading && 'opacity-60')}>
        {rows.map((row) => {
          const key = rowKey(row);
          return (
            <div key={key} className={cn('flex gap-3 px-4 py-3', onRowClick && 'cursor-pointer active:bg-surface-2')}
              onClick={() => onRowClick?.(row)} role={onRowClick ? 'button' : undefined} tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={(e) => e.key === 'Enter' && onRowClick?.(row)}>
              {selectable && (
                <input type="checkbox" aria-label="Select row" className="mt-1 size-4 accent-[var(--accent)]" checked={selected?.has(key) ?? false}
                  onClick={(e) => e.stopPropagation()} onChange={() => toggle(key)} />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-2 text-sm font-medium text-fg">{cardTitle(row)}</p>
                  {cardBadge?.(row)}
                </div>
                {cardMeta && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-3">{cardMeta(row)}</div>}
              </div>
            </div>
          );
        })}
        {footer}
      </div>
    );
  }

  return (
    <div className={cn('relative overflow-x-auto scrollbar-thin', loading && 'opacity-60 transition-opacity')}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {selectable && (
              <th scope="col" className="sticky top-0 z-10 w-10 border-b border-border bg-surface-2 px-4 py-2.5 text-left">
                <input type="checkbox" aria-label="Select all rows on this page" className="size-4 accent-[var(--accent)]" checked={allSelected} onChange={toggleAll} />
              </th>
            )}
            {columns.map((col, i) => {
              const active = sort === col.sortKey;
              const Icon = active ? (order === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown;
              return (
                <th key={col.key} scope="col" aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={cn('sticky top-0 z-10 border-b border-border bg-surface-2 px-4 py-2.5 text-left text-xs font-semibold tracking-wide text-fg-3 uppercase whitespace-nowrap',
                    PRIORITY_CLASS[col.priority ?? 1], col.align === 'right' && 'text-right', i === 0 && !selectable && 'sticky left-0 z-20', col.headerClassName)}>
                  {col.sortKey && onSort ? (
                    <button type="button" onClick={() => onSort(col.sortKey, active && order === 'desc' ? 'asc' : 'desc')}
                      className={cn('inline-flex items-center gap-1 hover:text-fg', active && 'text-fg')}>
                      {col.header}<Icon className="size-3.5" aria-hidden />
                    </button>
                  ) : col.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row);
            const isSelected = selected?.has(key);
            return (
              <tr key={key} onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn('group transition-colors', onRowClick && 'cursor-pointer', isSelected ? 'bg-accent-soft/60' : 'hover:bg-surface-2/70', rowClassName?.(row))}>
                {selectable && (
                  <td className="border-b border-border px-4" style={{ paddingBlock: 'var(--row-py)' }}>
                    <input type="checkbox" aria-label="Select row" className="size-4 accent-[var(--accent)]" checked={isSelected ?? false}
                      onClick={(e) => e.stopPropagation()} onChange={() => toggle(key)} />
                  </td>
                )}
                {columns.map((col, i) => (
                  <td key={col.key} style={{ paddingBlock: 'var(--row-py)' }}
                    className={cn('border-b border-border px-4 align-middle text-fg-2', PRIORITY_CLASS[col.priority ?? 1], col.align === 'right' && 'text-right tabular',
                      i === 0 && !selectable && 'sticky left-0 bg-surface group-hover:bg-surface-2/70', col.className)}>
                    {col.render ? col.render(row) : row[col.key] ?? '—'}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {footer}
    </div>
  );
}

export function Pagination({ meta, onPage, onPageSize, pageSizes = [25, 50, 100] }) {
  if (!meta) return null;
  const { page, pageSize, total, totalPages } = meta;
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-fg-3">
      <p className="tabular">
        <span className="hidden sm:inline">Showing </span>
        <span className="font-medium text-fg">{formatNumber(from, { compactAbove: 1e9 })}-{formatNumber(to, { compactAbove: 1e9 })}</span> of{' '}
        <span className="font-medium text-fg">{formatNumber(total, { compactAbove: 1e9 })}</span>
      </p>
      <div className="flex items-center gap-2">
        {onPageSize && (
          <label className="hidden items-center gap-2 sm:flex">
            <span className="sr-only">Rows per page</span>
            <Select className="h-8 w-20 text-xs" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
              {pageSizes.map((s) => <option key={s} value={s}>{s} / page</option>)}
            </Select>
          </label>
        )}
        <button type="button" className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-surface hover:bg-surface-2 disabled:opacity-40"
          onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronLeft className="size-4" /></button>
        <span className="tabular min-w-16 text-center text-xs">Page {page} / {totalPages}</span>
        <button type="button" className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-surface hover:bg-surface-2 disabled:opacity-40"
          onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label="Next page"><ChevronRight className="size-4" /></button>
      </div>
    </div>
  );
}
