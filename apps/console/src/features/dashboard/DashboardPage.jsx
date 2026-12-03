import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BadgeCheck, CalendarClock, ClipboardCheck, Database, Download, FileStack, Paperclip, UploadCloud, Workflow, XCircle,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useRealtimeEvent } from '../../app/providers/RealtimeProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { cn, formatBytes, formatNumber, formatRelative, humanize, tenderCode } from '../../shared/lib/format.js';
import { REASON_HELP, TENDER_STATUS } from '../../shared/lib/status.js';
import {
  ChartCard, DataTableMini, HorizontalStackedBars, Legend, RankedBars, SegmentedBar, StackedColumns, useVizColors,
} from '../../shared/ui/charts.jsx';
import {
  Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, ReconciliationBar, SegmentedControl, Skeleton, StatCard, StatusBadge,
} from '../../shared/ui/index.js';

const RANGE_OPTIONS = [{ value: '7d', label: '7D' }, { value: '30d', label: '30D' }, { value: '90d', label: '90D' }, { value: '12m', label: '12M' }];
const OUTCOME_SERIES = [
  { key: 'valid', label: 'Valid', token: '--viz-valid' },
  { key: 'review', label: 'Review', token: '--viz-review' },
  { key: 'failed', label: 'Failed', token: '--viz-rejected' },
];
const SOURCE_SERIES = [
  { key: 'validated', label: 'Validated', token: '--viz-valid' },
  { key: 'review', label: 'In review', token: '--viz-review' },
  { key: 'rejected', label: 'Rejected', token: '--viz-rejected' },
];

function bucketLabel(granularity) {
  return (iso) => {
    const d = new Date(`${iso}T00:00:00Z`);
    if (granularity === 'month') return d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  };
}

export function DashboardPage() {
  usePage({ title: 'Operations Dashboard' });
  const navigate = useNavigate();
  const { user, canOperate } = useAuth();
  const [range, setRange] = useState('30d');
  const stats = useApi(() => api.dashboard.stats(), []);
  const charts = useApi(() => api.dashboard.charts({ range }), [range]);
  const recentTenders = useApi(() => api.dashboard.recentTenders(), []);
  const recentRuns = useApi(() => api.dashboard.recentRuns(), []);
  const recentDocs = useApi(() => api.dashboard.recentDocuments(), []);
  const colors = useVizColors();

  const refreshTimer = useRef(null);
  const refreshAll = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      stats.reload(); charts.reload(); recentTenders.reload(); recentRuns.reload(); recentDocs.reload();
    }, 800);
  }, [stats, charts, recentTenders, recentRuns, recentDocs]);
  useRealtimeEvent('run.finished', refreshAll);
  useRealtimeEvent('run.queued', () => recentRuns.reload());
  useRealtimeEvent('run.progress', (p) => recentRuns.setData((d) => d && ({
    data: d.data.map((r) => (r.id === p.runId ? { ...r, status: 'running', counts: { total: p.TotalRecords, valid: p.ValidRecords, review: p.ReviewRecords,
      failed: p.FailedRecords, duplicate: p.DuplicateRecords, unchanged: p.UnchangedRecords, pending: p.PendingRecords } } : r)),
  })));

  const s = stats.data;
  const statusParts = useMemo(() => {
    const split = Object.fromEntries((charts.data?.statusSplit ?? []).map((x) => [x.status, x.count]));
    return ['valid', 'approved', 'review', 'rejected'].map((k) => ({ label: TENDER_STATUS[k].label, value: split[k] ?? 0, color: colors[`viz-${k}`] }));
  }, [charts.data, colors]);
  const granularity = charts.data?.granularity ?? 'day';
  const throughputEmpty = (charts.data?.throughput ?? []).every((b) => !b.valid && !b.review && !b.failed);
  const hour = new Date().getHours();

  return (
    <div className="mx-auto max-w-[110rem] space-y-6">
      <PageHeader
        eyebrow={hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}
        title={`${user?.fullName?.split(' ')[0] ?? ''}, here is your pipeline today`}
        description="Live figures from SQL Server: extraction throughput, validation outcomes and what needs a human decision."
        actions={(
          <>
            {canOperate && <Button icon={UploadCloud} onClick={() => navigate('/ingestion')}>Upload exports</Button>}
            <Button variant="secondary" icon={ClipboardCheck} onClick={() => navigate('/review')}>Review queue</Button>
            <a href={api.tenders.exportUrl({ format: 'xlsx', status: 'validated' })}><Button variant="secondary" icon={Download}>Export validated</Button></a>
          </>
        )}
      />

      {stats.error ? <Card><ErrorState problem={stats.error} onRetry={stats.reload} /></Card> : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-6">
          <StatCard label="Total tenders" value={s?.totalTenders} icon={FileStack} loading={!s} delta={s?.newThisWeek} deltaLabel="new in the last 7 days"
            onClick={() => navigate('/tenders')} tone="accent" />
          <StatCard label="Validated" value={s?.validated} icon={BadgeCheck} loading={!s} tone="ok"
            hint={s?.validationRate !== null && s?.validationRate !== undefined ? `${s.validationRate}% validation rate` : 'valid + approved'} onClick={() => navigate('/validated')} />
          <StatCard label="In review" value={s?.review} icon={AlertTriangle} loading={!s} tone="warn" hint="need a human decision" onClick={() => navigate('/review')} />
          <StatCard label="Pending runs" value={s?.pendingRuns} icon={Workflow} loading={!s} hint={s ? `${s.runningRuns} running · ${s.queuedRuns} queued` : ''}
            onClick={() => navigate('/pipeline')} />
          <StatCard label="Records processed" value={s?.processedRecords} icon={Database} loading={!s}
            hint={s ? `${formatNumber(s.duplicateRecords)} duplicates skipped` : ''} />
          <StatCard label="Failed runs" value={s?.failedRuns} icon={XCircle} loading={!s} tone={s?.failedRuns ? 'bad' : 'neutral'}
            hint={s ? `${formatNumber(s.failedRecords)} failed records` : ''} onClick={() => navigate('/pipeline?status=failed')} />
        </div>
      )}

      {s && (s.closingThisWeek > 0 || s.attachmentIssues > 0 || s.pendingRecords > 0) && (
        <div className="flex flex-wrap gap-2">
          {s.closingThisWeek > 0 && <Link to="/calendar" className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-fg-2 hover:border-border-strong"><CalendarClock className="size-3.5 text-warn" />{s.closingThisWeek} tenders close within 7 days</Link>}
          {s.attachmentIssues > 0 && <Link to="/tenders?attachmentIssues=true" className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-fg-2 hover:border-border-strong"><Paperclip className="size-3.5 text-bad" />{s.attachmentIssues} attachments need attention</Link>}
          {s.pendingRecords > 0 && <Link to="/ingestion" className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-fg-2 hover:border-border-strong"><Database className="size-3.5 text-info" />{formatNumber(s.pendingRecords)} uploaded records not yet extracted</Link>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ChartCard className="xl:col-span-2" title="Extraction activity" subtitle={`Records processed per ${granularity}, by outcome`}
          loading={charts.loading && !charts.data} empty={charts.data && throughputEmpty}
          actions={<SegmentedControl label="Time range" value={range} onChange={setRange} options={RANGE_OPTIONS} />}
          legend={<Legend items={OUTCOME_SERIES.map((x) => ({ label: x.label, color: colors[x.token.slice(2)] }))} />}
          table={charts.data && <DataTableMini columns={[{ key: 'bucket', header: 'Period', render: (r) => bucketLabel(granularity)(r.bucket) },
            ...OUTCOME_SERIES.map((x) => ({ key: x.key, header: x.label, align: 'right' }))]} rows={charts.data.throughput} />}>
          {charts.data && <StackedColumns data={charts.data.throughput} series={OUTCOME_SERIES} xFormatter={bucketLabel(granularity)} height={260} />}
        </ChartCard>

        <ChartCard title="Tender status split" subtitle="Every tender in the registry" height={180} loading={charts.loading && !charts.data}
          table={<DataTableMini columns={[{ key: 'label', header: 'Status' }, { key: 'value', header: 'Tenders', align: 'right' }]} rows={statusParts} />}>
          <div className="px-2 pt-4">
            <SegmentedBar parts={statusParts} />
            <p className="mt-4 text-xs text-fg-3">
              <span className="font-semibold text-fg">Validated</span> = valid automatically + approved by a reviewer.
              Tenders in review need a human decision.
            </p>
          </div>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard title="Tenders by source portal" subtitle="Validated vs review vs rejected, per portal" loading={charts.loading && !charts.data}
          empty={charts.data && !charts.data.bySource.some((x) => x.total)}
          legend={<Legend items={SOURCE_SERIES.map((x) => ({ label: x.label, color: colors[x.token.slice(2)] }))} />}
          table={charts.data && <DataTableMini columns={[{ key: 'source', header: 'Source' }, ...SOURCE_SERIES.map((x) => ({ key: x.key, header: x.label, align: 'right' })),
            { key: 'total', header: 'Total', align: 'right' }]} rows={charts.data.bySource} />}>
          {charts.data && <HorizontalStackedBars data={charts.data.bySource.filter((x) => x.total)} series={SOURCE_SERIES} yKey="source" />}
        </ChartCard>

        <ChartCard title="Why tenders wait for review" subtitle="Open review reasons, by number of tenders" loading={charts.loading && !charts.data}
          table={charts.data && <DataTableMini columns={[{ key: 'reason', header: 'Reason', render: (r) => humanize(r.reason) }, { key: 'count', header: 'Tenders', align: 'right' }]} rows={charts.data.reviewReasons} />}>
          {charts.data && (
            <div className="px-2 pt-3">
              <RankedBars items={charts.data.reviewReasons.map((r) => ({ key: r.reason, value: r.count }))} formatLabel={humanize}
                onSelect={(item) => navigate(`/review?reason=${item.key}`)} />
              {charts.data.reviewReasons[0] && (
                <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-fg-3">
                  <span className="font-semibold text-fg">{humanize(charts.data.reviewReasons[0].reason)}:</span> {REASON_HELP[charts.data.reviewReasons[0].reason] ?? ''}
                </p>
              )}
            </div>
          )}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Recently updated tenders" actions={<Link to="/tenders" className="text-xs font-medium text-accent-text hover:underline">View all</Link>} />
          {recentTenders.loading && !recentTenders.data ? <div className="space-y-3 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
            : !recentTenders.data?.data.length ? <EmptyState title="No tenders yet" description="Upload a scraper export and start an extraction run." />
              : (
                <ul className="divide-y divide-border">
                  {recentTenders.data.data.map((t) => (
                    <li key={t.id}>
                      <Link to={`/tenders/${t.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-surface-2/60 sm:px-5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{t.title ?? tenderCode(t.id)}</p>
                          <p className="mt-0.5 truncate text-xs text-fg-3">{tenderCode(t.id)} · {t.source?.name ?? t.scriptName} · {formatRelative(t.updatedAt)}</p>
                        </div>
                        <StatusBadge value={t.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
        </Card>

        <Card>
          <CardHeader title="Latest pipeline runs" actions={<Link to="/pipeline" className="text-xs font-medium text-accent-text hover:underline">All runs</Link>} />
          {recentRuns.loading && !recentRuns.data ? <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
            : !recentRuns.data?.data.length ? <EmptyState icon={Workflow} title="No runs yet" description="Runs appear here as soon as an extraction starts." />
              : (
                <ul className="divide-y divide-border">
                  {recentRuns.data.data.map((r) => (
                    <li key={r.id}>
                      <Link to={`/pipeline/runs/${r.id}`} className="block px-4 py-3 hover:bg-surface-2/60 sm:px-5">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-fg">Run #{r.id} <span className="font-normal text-fg-3">· {r.type} · {formatRelative(r.createdAt)}</span></p>
                          <StatusBadge kind="run" value={r.status} />
                        </div>
                        <ReconciliationBar counts={r.counts} showLegend={false} />
                        <p className="mt-1.5 text-xs text-fg-3 tabular">{formatNumber(r.processed)} / {formatNumber(r.counts.total)} records</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
        </Card>

        <Card>
          <CardHeader title="Latest uploads" actions={canOperate && <Link to="/ingestion" className="text-xs font-medium text-accent-text hover:underline">Upload</Link>} />
          {recentDocs.loading && !recentDocs.data ? <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
            : !recentDocs.data?.data.length ? <EmptyState icon={UploadCloud} title="No uploads yet" />
              : (
                <ul className="divide-y divide-border">
                  {recentDocs.data.data.map((d) => (
                    <li key={d.id}>
                      <Link to={`/ingestion/documents/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60 sm:px-5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{d.name}</p>
                          <p className="mt-0.5 truncate text-xs text-fg-3">
                            {d.records ? `${formatNumber(d.records)} records · ` : ''}{formatBytes(d.size)} · {d.uploadedBy?.name} · {formatRelative(d.createdAt)}
                          </p>
                        </div>
                        <StatusBadge kind="document" value={d.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
        </Card>
      </div>

      <div className={cn('flex items-center justify-end gap-1 text-xs text-fg-3')}>
        <Link to="/reports" className="inline-flex items-center gap-1 hover:text-fg">Open Insights &amp; Reports <ArrowRight className="size-3.5" /></Link>
      </div>
    </div>
  );
}
