import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Gauge, Percent, Timer, Workflow } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useQueryState } from '../../shared/hooks/index.js';
import { formatDateTime, formatDuration, formatNumber, humanize } from '../../shared/lib/format.js';
import { ChartCard, DataTableMini, Legend, RankedBars, StackedColumns, useVizColors } from '../../shared/ui/charts.jsx';
import { Button, Card, CardHeader, ErrorState, Field, Input, Menu, PageHeader, Select, SkeletonCards, StatCard, StatusBadge } from '../../shared/ui/index.js';

const MONTH_SERIES = [
  { key: 'validated', label: 'Validated', token: '--viz-valid' },
  { key: 'review', label: 'In review', token: '--viz-review' },
  { key: 'rejected', label: 'Rejected', token: '--viz-rejected' },
];

export function ReportsPage() {
  usePage({ title: 'Insights & Reports' });
  const [filters, update] = useQueryState({});
  const sources = useApi(() => api.sources.list(), []);
  const report = useApi(() => api.reports.summary(filters), [JSON.stringify(filters)]);
  const colors = useVizColors();
  const r = report.data;
  const exportUrl = (type, format) => api.reports.exportUrl({ ...filters, type, format });
  const monthly = useMemo(() => (r?.monthly ?? []).map((m) => ({ ...m, bucket: m.month })), [r]);

  return (
    <div className="mx-auto max-w-[110rem] space-y-5">
      <PageHeader title="Insights & Reports" description="Extraction volume, validation quality, per-portal performance and failures, computed live from SQL Server."
        actions={(
          <>
            <a href={exportUrl('summary', 'xlsx')}><Button icon={FileSpreadsheet}>Full report (.xlsx)</Button></a>
            <Menu items={['summary', 'sources', 'monthly', 'reasons', 'failures'].map((type) => ({ label: `${humanize(type)} (CSV)`, icon: Download, onClick: () => window.location.assign(exportUrl(type, 'csv')) }))}
              trigger={({ toggle }) => <Button variant="secondary" icon={Download} onClick={toggle}>CSV</Button>} />
          </>
        )} />

      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label="From">{(id) => <Input id={id} type="date" value={filters.from ?? ''} onChange={(e) => update({ from: e.target.value })} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="date" value={filters.to ?? ''} onChange={(e) => update({ to: e.target.value })} />}</Field>
        <Field label="Source" className="min-w-56">{(id) => (
          <Select id={id} value={filters.sourceId ?? ''} onChange={(e) => update({ sourceId: e.target.value })}>
            <option value="">All sources</option>{(sources.data?.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
          </Select>
        )}</Field>
        {(filters.from || filters.to || filters.sourceId) && <Button variant="ghost" onClick={() => update({ from: '', to: '', sourceId: '' })}>Reset</Button>}
      </Card>

      {report.error ? <Card><ErrorState problem={report.error} onRetry={report.reload} /></Card> : !r ? <SkeletonCards count={4} className="grid-cols-2 lg:grid-cols-4" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Tenders" value={r.totals.total} hint={`${formatNumber(r.totals.corrected)} manually corrected`} />
            <StatCard label="Validation rate" value={r.totals.validationRate ?? 0} icon={Percent} tone="ok" hint={`${formatNumber(r.totals.autoValid)} automatic · ${formatNumber(r.totals.approved)} approved`} />
            <StatCard label="Run success rate" value={r.runs.successRate ?? 0} icon={Gauge} hint={`${formatNumber(r.runs.total)} runs · ${formatNumber(r.runs.failed)} failed`} />
            <StatCard label="Throughput (records/min)" value={r.runs.recordsPerMinute ?? 0} icon={Timer} hint={`avg run ${formatDuration(r.runs.avgSeconds)}`} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <ChartCard className="xl:col-span-2" title="Monthly extraction" subtitle="Tenders added per month, by current status" empty={!monthly.length}
              legend={<Legend items={MONTH_SERIES.map((s) => ({ label: s.label, color: colors[s.token.slice(2)] }))} />}
              table={<DataTableMini columns={[{ key: 'month', header: 'Month' }, ...MONTH_SERIES.map((s) => ({ key: s.key, header: s.label, align: 'right' })), { key: 'total', header: 'Total', align: 'right' }]} rows={monthly} />}>
              <StackedColumns data={monthly} series={MONTH_SERIES} xFormatter={(m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })} />
            </ChartCard>
            <ChartCard title="Top review reasons" subtitle="Tenders affected (open and resolved)"
              table={<DataTableMini columns={[{ key: 'Reason', header: 'Reason', render: (x) => humanize(x.Reason) }, { key: 'tenders', header: 'Tenders', align: 'right' }, { key: 'resolved', header: 'Resolved', align: 'right' }]} rows={r.reviewReasons} />}>
              <div className="px-2 pt-3"><RankedBars items={r.reviewReasons.map((x) => ({ key: x.Reason, value: x.tenders }))} formatLabel={humanize} /></div>
            </ChartCard>
          </div>

          <Card className="overflow-hidden">
            <CardHeader title="Source-wise report" actions={<a href={exportUrl('sources', 'csv')} className="text-xs font-medium text-accent-text hover:underline">CSV</a>} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-2 text-xs text-fg-3"><tr>
                  {['Source', 'Tenders', 'Valid (auto)', 'Approved', 'In review', 'Rejected', 'Validated %', 'Avg open issues'].map((h, i) => <th key={h} className={`px-4 py-2.5 font-semibold ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}
                </tr></thead>
                <tbody>{r.bySource.map((s) => (
                  <tr key={s.Id} className="border-t border-border">
                    <td className="px-4 py-2.5 font-medium text-fg"><Link to={`/sources/${s.Id}`} className="hover:underline">{s.DisplayName}</Link></td>
                    {[s.total, s.autoValid, s.approved, s.review, s.rejected].map((v, i) => <td key={i} className="px-4 py-2.5 text-right text-fg-2 tabular">{formatNumber(v)}</td>)}
                    <td className="px-4 py-2.5 text-right font-medium text-fg tabular">{s.validatedRate ?? '—'}{s.validatedRate !== null && '%'}</td>
                    <td className="px-4 py-2.5 text-right text-fg-2 tabular">{s.avgOpenIssues ?? '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="overflow-hidden">
              <CardHeader icon={Workflow} title="Failed & partial runs" />
              <ul className="max-h-80 divide-y divide-border overflow-y-auto">
                {r.failures.runs.length === 0 && <li className="px-5 py-4 text-sm text-fg-3">No failed runs in this period.</li>}
                {r.failures.runs.map((x) => (
                  <li key={x.Id}><Link to={`/pipeline/runs/${x.Id}`} className="block px-5 py-3 hover:bg-surface-2/60">
                    <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-fg">Run #{x.Id} <span className="font-normal text-fg-3">· {formatDateTime(x.CreatedAt)}</span></span><StatusBadge kind="run" value={x.Status} /></div>
                    {x.error && <p className="mt-1 line-clamp-2 font-mono text-xs text-fg-3">{x.error}</p>}
                  </Link></li>
                ))}
              </ul>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader title="Record failures by error" />
              <div className="max-h-80 overflow-y-auto px-5 py-3">
                {r.failures.records.length ? <DataTableMini columns={[{ key: 'error', header: 'Error', render: (x) => <span className="font-mono">{x.error}</span> }, { key: 'records', header: 'Records', align: 'right' }]} rows={r.failures.records} />
                  : <p className="text-sm text-fg-3">No failed records.</p>}
                {r.failures.attachments.length > 0 && (
                  <>
                    <p className="mt-5 mb-2 text-xs font-semibold tracking-wide text-fg-3 uppercase">Attachment outcomes</p>
                    <DataTableMini columns={[{ key: 'source', header: 'Source' }, { key: 'status', header: 'Status', render: (x) => humanize(x.status) }, { key: 'count', header: 'Files', align: 'right' }]} rows={r.failures.attachments} />
                  </>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
