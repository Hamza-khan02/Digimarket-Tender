import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, ExternalLink, Inbox, Search, UserRound } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useRealtimeEvent } from '../../app/providers/RealtimeProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useDebounce, useMediaQuery, useQueryState } from '../../shared/hooks/index.js';
import { cn, formatMoney, formatRelative, humanize, tenderCode } from '../../shared/lib/format.js';
import { REASON_HELP } from '../../shared/lib/status.js';
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, PageLoader, Pagination, SegmentedControl, SkeletonRows } from '../../shared/ui/index.js';
import { BulkActionBar } from '../tenders/TendersPage.jsx';

const ReviewTab = lazy(() => import('../tenders/tabs/ReviewTab.jsx').then((m) => ({ default: m.ReviewTab })));

function InlineReview({ id, onChanged }) {
  const navigate = useNavigate();
  const tender = useApi(() => api.tenders.get(id), [id], { keepPrevious: false });
  if (tender.error) return <Card><ErrorState problem={tender.error} onRetry={tender.reload} /></Card>;
  if (!tender.data) return <PageLoader />;
  const t = tender.data;
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="font-mono text-xs text-fg-3">{tenderCode(t.id)} · {t.source?.name}</p>
          <h2 className="mt-1 line-clamp-2 text-base font-semibold text-fg">{t.title}</h2>
          <p className="mt-0.5 text-sm text-fg-3">{t.organization} · {formatMoney(t.estimatedValue, t.currency)}</p>
        </div>
        <Button size="sm" variant="secondary" iconRight={ExternalLink} onClick={() => navigate(`/tenders/${t.id}`)}>Full record</Button>
      </Card>
      <Suspense fallback={<PageLoader />}><ReviewTab tender={t} onChanged={() => { tender.reload(); onChanged(); }} /></Suspense>
    </div>
  );
}

export function ReviewQueuePage() {
  const navigate = useNavigate();
  const { isAdmin, canOperate } = useAuth();
  const wide = useMediaQuery('(min-width: 1280px)');
  const [filters, update] = useQueryState({ page: '1', pageSize: '25', sort: 'created', order: 'asc' });
  const [q, setQ] = useState(filters.q ?? '');
  const debounced = useDebounce(q, 350);
  const [selected, setSelected] = useState(new Set());
  const [active, setActive] = useState(null);
  const reviewing = wide && active ? { type: 'tender', id: String(active) } : null;
  usePage({ title: reviewing ? `Review Queue · ${tenderCode(active)}` : 'Review Queue', breadcrumbs: [{ label: 'Tenders' }], entity: reviewing, editing: Boolean(reviewing) });

  useEffect(() => { if ((filters.q ?? '') !== debounced) update({ q: debounced }); }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps
  const queue = useApi((signal) => api.review.queue(filters, signal), [JSON.stringify(filters)]);
  useRealtimeEvent('run.finished', () => queue.reload());
  const rows = useMemo(() => queue.data?.data ?? [], [queue.data]);
  useEffect(() => { if (wide && rows.length && !rows.some((r) => r.id === active)) setActive(rows[0].id); }, [wide, rows, active]);

  const open = (t) => (wide ? setActive(t.id) : navigate(`/tenders/${t.id}?tab=review`));
  const toggle = (id) => setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <div className="mx-auto max-w-[120rem] space-y-5">
      <PageHeader title="Review Queue" description="Tenders that failed validation or need a human decision. Fix fields, translate, resolve issues, then approve or reject."
        actions={queue.data?.meta && <Badge tone="warn" icon={ClipboardCheck}>{queue.data.meta.total} waiting</Badge>} />

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl label="Assignment" size="md" value={filters.assignee ?? ''} onChange={(assignee) => update({ assignee })} options={[
          { value: '', label: 'All' },
          { value: 'me', label: <span className="inline-flex items-center gap-1"><UserRound className="size-3.5" />My queue{queue.data?.meta.assignedToMe ? ` (${queue.data.meta.assignedToMe})` : ''}</span> },
          { value: 'unassigned', label: 'Unassigned' },
        ]} />
        <div className="min-w-0 flex-1 basis-56"><Input icon={Search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the queue…" aria-label="Search the queue" /></div>
      </div>

      {queue.data?.meta.reasons?.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by reason">
          <button type="button" onClick={() => update({ reason: '' })} className={cn('rounded-full border px-3 py-1 text-xs font-medium', !filters.reason ? 'border-accent bg-accent-soft text-accent-text' : 'border-border bg-surface text-fg-2 hover:border-border-strong')}>All reasons</button>
          {queue.data.meta.reasons.map((r) => (
            <button key={r.reason} type="button" title={REASON_HELP[r.reason]} onClick={() => update({ reason: filters.reason === r.reason ? '' : r.reason })}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium', filters.reason === r.reason ? 'border-accent bg-accent-soft text-accent-text' : 'border-border bg-surface text-fg-2 hover:border-border-strong')}>
              {humanize(r.reason)} <span className="tabular opacity-70">{r.count}</span>
            </button>
          ))}
        </div>
      )}

      <div className={cn('grid gap-5', wide && 'grid-cols-[26rem_minmax(0,1fr)]')}>
        <Card className="overflow-hidden xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6.5rem)] xl:self-start xl:overflow-y-auto">
          {queue.error ? <ErrorState problem={queue.error} onRetry={queue.reload} />
            : queue.loading && !rows.length ? <SkeletonRows rows={6} columns={2} />
              : !rows.length ? <EmptyState icon={Inbox} title="Nothing to review" description={filters.reason || filters.assignee ? 'No tenders match these filters.' : 'Every tender is validated. Nice work.'} />
                : (
                  <ul className="divide-y divide-border">
                    {rows.map((t) => (
                      <li key={t.id} className={cn('flex gap-3 px-4 py-3 transition-colors', active === t.id && wide ? 'bg-accent-soft/50' : 'hover:bg-surface-2/60')}>
                        {canOperate && <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" aria-label={`Select ${tenderCode(t.id)}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />}
                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(t)}>
                          <p className="line-clamp-2 text-sm font-medium text-fg">{t.title ?? tenderCode(t.id)}</p>
                          <p className="mt-0.5 truncate text-xs text-fg-3">{tenderCode(t.id)} · {t.source?.name ?? t.scriptName} · {formatRelative(t.createdAt)}</p>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {t.issues.slice(0, 3).map((i) => <Badge key={i.reason + i.field} tone={i.reason === 'schema_violation' ? 'bad' : 'warn'}>{humanize(i.reason)}</Badge>)}
                            {t.issues.length > 3 && <Badge>+{t.issues.length - 3}</Badge>}
                            {t.language && t.language !== 'EN' && <Badge tone="accent">{t.language}</Badge>}
                            {t.assignee && <Badge icon={UserRound}>{t.assignee.name}</Badge>}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
          <Pagination meta={queue.data?.meta} onPage={(page) => update({ page }, { resetPage: false })} />
        </Card>
        {wide && (active ? <InlineReview key={active} id={active} onChanged={queue.reload} /> : <Card><EmptyState icon={ClipboardCheck} title="Select a tender to review" /></Card>)}
      </div>

      <BulkActionBar selected={selected} clear={() => setSelected(new Set())} onDone={queue.reload} isAdmin={isAdmin} />
    </div>
  );
}
