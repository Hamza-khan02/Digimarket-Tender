import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useMediaQuery } from '../../shared/hooks/index.js';
import { cn, formatPortalDate, tenderCode } from '../../shared/lib/format.js';
import { TENDER_STATUS } from '../../shared/lib/status.js';
import { Badge, Button, Card, Checkbox, EmptyState, ErrorState, IconButton, PageHeader, SegmentedControl, Skeleton, StatusBadge } from '../../shared/ui/index.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const isoDay = (d) => d.toISOString().slice(0, 10);

function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, month, 1 - offset));
  return Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i)));
}

export function CalendarPage() {
  usePage({ title: 'Deadline Calendar', breadcrumbs: [{ label: 'Tenders' }] });
  const navigate = useNavigate();
  const phone = useMediaQuery('(max-width: 767px)');
  const today = new Date();
  const [cursor, setCursor] = useState({ y: today.getUTCFullYear(), m: today.getUTCMonth() });
  const [view, setView] = useState('month');
  const [watchedOnly, setWatchedOnly] = useState(false);
  const days = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor]);
  const from = days[0];
  const to = new Date(days[41].getTime() + 86_400_000);
  const events = useApi(() => api.workspace.calendar({ from: from.toISOString(), to: to.toISOString(), watchedOnly: watchedOnly ? 'true' : undefined }), [cursor.y, cursor.m, watchedOnly]);
  const byDay = useMemo(() => {
    const map = new Map();
    for (const e of events.data?.data ?? []) {
      const key = String(e.NoticeDeadline).slice(0, 10);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(e);
    }
    return map;
  }, [events.data]);
  const effectiveView = phone ? 'agenda' : view;
  const monthLabel = new Date(Date.UTC(cursor.y, cursor.m, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const shift = (delta) => setCursor(({ y, m }) => { const d = new Date(Date.UTC(y, m + delta, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() }; });
  const agenda = [...byDay.entries()].filter(([day]) => day.slice(0, 7) === `${cursor.y}-${String(cursor.m + 1).padStart(2, '0')}`).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="mx-auto max-w-[110rem] space-y-5">
      <PageHeader title="Deadline Calendar" description="Closing dates of open tenders (portal time). Assumed deadlines - publish date + 15 days - are marked."
        actions={(
          <>
            <Checkbox label="Watchlist only" checked={watchedOnly} onChange={(e) => setWatchedOnly(e.target.checked)} />
            {!phone && <SegmentedControl label="View" value={view} onChange={setView} options={[{ value: 'month', label: 'Month' }, { value: 'agenda', label: 'Agenda' }]} />}
          </>
        )} />
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-1">
            <IconButton icon={ChevronLeft} label="Previous month" size="sm" onClick={() => shift(-1)} />
            <IconButton icon={ChevronRight} label="Next month" size="sm" onClick={() => shift(1)} />
            <h2 className="ml-2 text-base font-semibold text-fg">{monthLabel}</h2>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setCursor({ y: today.getUTCFullYear(), m: today.getUTCMonth() })}>Today</Button>
        </div>
        {events.error ? <ErrorState problem={events.error} onRetry={events.reload} />
          : events.loading && !events.data ? <Skeleton className="m-4 h-96" />
            : effectiveView === 'month' ? (
              <div className="grid grid-cols-7">
                {WEEKDAYS.map((d) => <div key={d} className="border-b border-border bg-surface-2 px-2 py-2 text-center text-xs font-semibold text-fg-3">{d}</div>)}
                {days.map((day) => {
                  const key = isoDay(day);
                  const inMonth = day.getUTCMonth() === cursor.m;
                  const isToday = key === isoDay(today);
                  const list = byDay.get(key) ?? [];
                  return (
                    <div key={key} className={cn('min-h-28 border-r border-b border-border p-1.5 last:border-r-0 [&:nth-child(7n)]:border-r-0', !inMonth && 'bg-surface-2/50')}>
                      <p className={cn('mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs', isToday ? 'bg-accent font-semibold text-accent-fg' : inMonth ? 'text-fg-2' : 'text-fg-3')}>{day.getUTCDate()}</p>
                      <ul className="space-y-1">
                        {list.slice(0, 3).map((e) => (
                          <li key={e.Id}>
                            <button type="button" onClick={() => navigate(`/tenders/${e.Id}`)} title={`${e.Title} · ${e.SourceName ?? ''}`}
                              className="flex w-full items-center gap-1 truncate rounded border-l-2 bg-surface-2 px-1.5 py-0.5 text-left text-[0.7rem] text-fg-2 hover:bg-surface-3"
                              style={{ borderLeftColor: TENDER_STATUS[e.Status]?.viz }}>
                              {e.Watched && <Star className="size-3 shrink-0 fill-current text-warn" aria-label="watched" />}
                              <span className="truncate">{e.IsDeadlineAssumed ? '~ ' : ''}{e.Title}</span>
                            </button>
                          </li>
                        ))}
                        {list.length > 3 && <li className="px-1 text-[0.68rem] text-fg-3">+{list.length - 3} more</li>}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : agenda.length ? (
              <ol className="divide-y divide-border">
                {agenda.map(([day, list]) => (
                  <li key={day} className="px-4 py-3 sm:px-5">
                    <p className="mb-2 text-xs font-semibold tracking-wide text-fg-3 uppercase">{new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p>
                    <ul className="space-y-2">
                      {list.map((e) => (
                        <li key={e.Id}><button type="button" onClick={() => navigate(`/tenders/${e.Id}`)} className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-surface-2">
                          <span className="mt-1 h-8 w-1 shrink-0 rounded-full" style={{ background: TENDER_STATUS[e.Status]?.viz }} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-1 text-sm font-medium text-fg">{e.Title}</span>
                            <span className="text-xs text-fg-3">{tenderCode(e.Id)} · {e.SourceName} · {formatPortalDate(e.NoticeDeadline)}</span>
                          </span>
                          <span className="flex flex-col items-end gap-1">{e.IsDeadlineAssumed && <Badge>assumed</Badge>}{e.Watched && <Star className="size-4 fill-current text-warn" aria-label="watched" />}<StatusBadge value={e.Status} /></span>
                        </button></li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            ) : <EmptyState icon={CalendarDays} title="No deadlines this month" description={watchedOnly ? 'None of your watched tenders closes this month.' : 'No open tender closes this month.'} />}
      </Card>
      <div className="flex flex-wrap gap-4 text-xs text-fg-3">
        {Object.entries(TENDER_STATUS).filter(([k]) => k !== 'rejected').map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1.5"><span className="h-3 w-1 rounded-full" style={{ background: v.viz }} />{v.label}</span>
        ))}
        <span>~ assumed deadline</span>
      </div>
    </div>
  );
}
