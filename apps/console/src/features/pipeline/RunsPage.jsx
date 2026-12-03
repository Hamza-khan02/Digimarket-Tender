import { useNavigate } from 'react-router-dom';
import { Workflow } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useRealtime, useRealtimeEvent } from '../../app/providers/RealtimeProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useInterval, useQueryState } from '../../shared/hooks/index.js';
import { formatDateTime, formatDuration, formatNumber } from '../../shared/lib/format.js';
import { RUN_STATUS } from '../../shared/lib/status.js';
import { Card, DataTable, EmptyState, PageHeader, Pagination, ReconciliationBar, Select, StatusBadge } from '../../shared/ui/index.js';

export function RunsPage() {
  usePage({ title: 'Pipeline Runs' });
  const navigate = useNavigate();
  const { connected } = useRealtime();
  const [filters, update] = useQueryState({ page: '1', pageSize: '25', sort: 'id', order: 'desc' });
  const runs = useApi((signal) => api.runs.list(filters, signal), [JSON.stringify(filters)]);
  const hasActive = runs.data?.data.some((r) => ['queued', 'running'].includes(r.status));
  useInterval(runs.reload, 5000, { enabled: hasActive && !connected });
  useRealtimeEvent('run.finished', runs.reload);
  useRealtimeEvent('run.queued', runs.reload);
  useRealtimeEvent('run.progress', (p) => runs.setData((d) => d && ({ ...d, data: d.data.map((r) => (r.id === p.runId ? {
    ...r, status: 'running', processed: p.TotalRecords - p.PendingRecords,
    counts: { total: p.TotalRecords, valid: p.ValidRecords, review: p.ReviewRecords, failed: p.FailedRecords, duplicate: p.DuplicateRecords, unchanged: p.UnchangedRecords, pending: p.PendingRecords },
  } : r)) })));

  return (
    <div className="mx-auto max-w-[110rem] space-y-5">
      <PageHeader title="Pipeline Runs" description="Each run streams the engine over one or more scraper exports. The ledger accounts for every input record."
        actions={(
          <Select className="w-52" aria-label="Filter by status" value={filters.status ?? ''} onChange={(e) => update({ status: e.target.value })}>
            <option value="">All statuses</option>
            {Object.entries(RUN_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        )} />
      <Card className="overflow-hidden">
        <DataTable rows={runs.data?.data} loading={runs.loading} error={runs.error} onRetry={runs.reload}
          sort={filters.sort} order={filters.order} onSort={(sort, order) => update({ sort, order }, { resetPage: false })}
          onRowClick={(r) => navigate(`/pipeline/runs/${r.id}`)}
          empty={<EmptyState icon={Workflow} title="No runs yet" description="Upload a scraper export on the Data Ingestion page to start the first run." />}
          columns={[
            { key: 'id', header: 'Run', sortKey: 'id', className: 'whitespace-nowrap font-medium text-fg', render: (r) => `#${r.id}` },
            { key: 'files', header: 'Files', className: 'max-w-[18rem]', render: (r) => <span className="line-clamp-2 text-xs">{r.documents?.join(', ') ?? '—'}</span> },
            { key: 'type', header: 'Type', priority: 3, render: (r) => <span className="capitalize">{r.type}</span> },
            { key: 'ledger', header: 'Ledger', className: 'min-w-[14rem]', priority: 2, render: (r) => (
              <div><ReconciliationBar counts={r.counts} showLegend={false} />
                <p className="mt-1 text-xs text-fg-3 tabular">{formatNumber(r.counts.valid)} valid · {formatNumber(r.counts.review)} review · {formatNumber(r.counts.failed)} failed · {formatNumber(r.counts.duplicate)} dup</p></div>
            ) },
            { key: 'total', header: 'Records', sortKey: 'total', align: 'right', render: (r) => `${formatNumber(r.processed)} / ${formatNumber(r.counts.total)}` },
            { key: 'started', header: 'Started', sortKey: 'created', priority: 3, className: 'whitespace-nowrap', render: (r) => formatDateTime(r.startedAt ?? r.queuedAt) },
            { key: 'duration', header: 'Duration', priority: 4, align: 'right', render: (r) => formatDuration(r.durationSeconds) },
            { key: 'by', header: 'By', priority: 4, render: (r) => r.createdBy?.name ?? 'system' },
            { key: 'status', header: 'Status', sortKey: 'status', render: (r) => <StatusBadge kind="run" value={r.status} /> },
          ]}
          cardTitle={(r) => `Run #${r.id} · ${r.documents?.[0] ?? r.type}`} cardBadge={(r) => <StatusBadge kind="run" value={r.status} />}
          cardMeta={(r) => [<span key="p" className="tabular">{formatNumber(r.processed)} / {formatNumber(r.counts.total)} records</span>, <span key="t">{formatDateTime(r.createdAt)}</span>]}
          footer={<Pagination meta={runs.data?.meta} onPage={(page) => update({ page }, { resetPage: false })} onPageSize={(pageSize) => update({ pageSize })} />} />
      </Card>
    </div>
  );
}
