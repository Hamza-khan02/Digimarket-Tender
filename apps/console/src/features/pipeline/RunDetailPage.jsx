import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, CircleAlert, FileWarning, RotateCcw, ScrollText, SearchX } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useRealtime, useRealtimeEvent } from '../../app/providers/RealtimeProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useInterval } from '../../shared/hooks/index.js';
import { formatDateTime, formatDuration, formatNumber, humanize, tenderCode } from '../../shared/lib/format.js';
import { OUTCOME } from '../../shared/lib/status.js';
import {
  Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DataTable, ErrorState, InlineAlert, KeyValueGrid, Modal, PageHeader, PageLoader, Pagination,
  ReconciliationBar, SegmentedControl, StatCard, StatusBadge,
} from '../../shared/ui/index.js';

function LogViewer({ runId, open, onClose }) {
  const logs = useApi(() => api.runs.logs(runId), [runId], { enabled: open });
  return (
    <Modal open={open} onClose={onClose} title={`Runtime log · run #${runId}`} size="xl" description={logs.data?.truncated ? 'Showing the end of the log.' : undefined}>
      <pre className="max-h-[65vh] overflow-auto rounded-lg bg-slate-950 p-4 font-mono text-[0.72rem] leading-relaxed whitespace-pre-wrap text-slate-200">
        {logs.loading ? 'Loading…' : logs.data?.text || 'The log is empty.'}
      </pre>
    </Modal>
  );
}

export function RunDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { canOperate } = useAuth();
  const { connected } = useRealtime();
  const run = useApi(() => api.runs.get(id), [id]);
  const [outcome, setOutcome] = useState('');
  const [page, setPage] = useState(1);
  const items = useApi(() => api.runs.items(id, { page, outcome }), [id, page, outcome]);
  const [dialog, setDialog] = useState(null);
  usePage({ title: `Run #${id}`, breadcrumbs: [{ label: 'Pipeline Runs', to: '/pipeline' }], entity: { type: 'run', id } });

  const active = ['queued', 'running'].includes(run.data?.status);
  useInterval(() => { run.reload(); items.reload(); }, 4000, { enabled: active && !connected });
  useRealtimeEvent('run.progress', (p) => {
    if (String(p.runId) !== String(id)) return;
    run.setData((r) => r && ({ ...r, status: 'running', processed: p.TotalRecords - p.PendingRecords,
      counts: { total: p.TotalRecords, valid: p.ValidRecords, review: p.ReviewRecords, failed: p.FailedRecords, duplicate: p.DuplicateRecords, unchanged: p.UnchangedRecords, pending: p.PendingRecords } }));
  });
  useRealtimeEvent('run.finished', (p) => { if (String(p.runId) === String(id)) { run.reload(); items.reload(); } });

  if (run.error) return <Card><ErrorState problem={run.error} onRetry={run.reload} /></Card>;
  if (!run.data) return <PageLoader />;
  const r = run.data;
  const rec = r.reconciliation;

  const retry = async () => {
    const next = await api.runs.retry(r.id);
    toast.success(`Retry run #${next.id} queued`, `${formatNumber(next.totalRecords)} record(s)`);
    navigate(`/pipeline/runs/${next.id}`);
  };
  const cancel = async () => {
    await api.runs.cancel(r.id);
    toast.info('Cancellation requested', 'Records already processed are kept; the rest stay pending and can be retried.');
    run.reload();
  };

  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <Link to="/pipeline" className="inline-flex items-center gap-1 text-sm text-fg-3 hover:text-fg"><ArrowLeft className="size-4" />Pipeline Runs</Link>
      <PageHeader title={`Run #${r.id}`} description={`${humanize(r.type)} run · ${r.documents?.length ?? 0} file(s) · started by ${r.createdBy?.name ?? 'PRISM'}${r.parentRunId ? ` · retry of #${r.parentRunId}` : ''}`}
        actions={(
          <>
            <StatusBadge kind="run" value={r.status} />
            <Button variant="secondary" icon={ScrollText} onClick={() => setDialog('logs')}>Logs</Button>
            {canOperate && active && <Button variant="secondary" icon={Ban} className="text-bad" onClick={() => setDialog('cancel')} disabled={r.cancelRequested}>{r.cancelRequested ? 'Cancelling…' : 'Cancel'}</Button>}
            {canOperate && !active && (r.counts.failed > 0 || r.counts.pending > 0) && <Button icon={RotateCcw} onClick={() => setDialog('retry')}>Retry {formatNumber(r.counts.failed + r.counts.pending)} record(s)</Button>}
          </>
        )} />

      {r.error && <InlineAlert tone="bad" icon={CircleAlert} title="The run failed"><pre className="mt-1 max-h-40 overflow-auto text-xs whitespace-pre-wrap">{r.error}</pre></InlineAlert>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Records" value={r.counts.total} />
        <StatCard label="Valid" value={r.counts.valid} tone="ok" />
        <StatCard label="Review" value={r.counts.review} tone="warn" />
        <StatCard label="Failed" value={r.counts.failed} tone={r.counts.failed ? 'bad' : 'neutral'} />
        <StatCard label="Duplicates" value={r.counts.duplicate} hint="re-crawls resolved" />
        <StatCard label="Unchanged" value={r.counts.unchanged} hint="incremental skip" />
      </div>

      <Card>
        <CardHeader title="Completeness ledger" subtitle="total = valid + review + failed + duplicate + unchanged + pending" />
        <CardBody className="space-y-4">
          <ReconciliationBar counts={r.counts} total={r.counts.total} />
          {rec && (
            <div className="flex flex-wrap gap-2">
              <Badge tone={rec.invariantOk ? 'ok' : 'bad'}>{rec.invariantOk ? 'Every record accounted for' : 'Ledger mismatch'}</Badge>
              {rec.expected !== null && rec.expected !== undefined && (
                <Badge tone={rec.expectedGap > 0 ? 'warn' : 'ok'}>Expected {formatNumber(rec.expected)} · received {formatNumber(rec.total)}{rec.expectedGap > 0 ? ` · ${formatNumber(rec.expectedGap)} missing` : ''}</Badge>
              )}
              {rec.manifestSize > 0 && <Badge tone={rec.missingCount ? 'warn' : 'ok'}>Manifest {formatNumber(rec.manifestSize)} · {formatNumber(rec.missingCount)} not received</Badge>}
            </div>
          )}
          <KeyValueGrid columns={3} items={[
            { label: 'Queued', value: formatDateTime(r.queuedAt) },
            { label: 'Started', value: formatDateTime(r.startedAt) },
            { label: 'Completed', value: formatDateTime(r.completedAt) },
            { label: 'Duration', value: formatDuration(r.durationSeconds) },
            { label: 'Throughput', value: r.durationSeconds ? `${Math.round(((r.counts.valid + r.counts.review) / r.durationSeconds) * 60)} records/min` : null },
            { label: 'Engine', value: r.engine ? `v${r.engine.version} · ${r.engine.fingerprint.slice(0, 12)}…` : null, mono: true },
            { label: 'Options', value: r.options ? Object.entries(r.options).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.length : v}`).join(' · ') : null, wide: true },
          ]} />
        </CardBody>
      </Card>

      {rec?.missing?.length > 0 && (
        <Card>
          <CardHeader icon={SearchX} title="Notices on the manifest that never arrived" subtitle="Re-scrape these, or check the portal pagination/session (challenge: missing tenders)" />
          <ul className="max-h-64 divide-y divide-border overflow-y-auto font-mono text-xs">
            {rec.missing.map((m) => <li key={m} className="px-5 py-2 break-all text-fg-2">{m}</li>)}
          </ul>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader icon={FileWarning} title="Records in this run" actions={(
          <SegmentedControl label="Outcome" value={outcome} onChange={(v) => { setOutcome(v); setPage(1); }} options={[
            { value: '', label: 'All' }, ...['valid', 'review', 'failed', 'duplicate', 'unchanged', 'pending'].filter((k) => r.counts[k]).map((k) => ({ value: k, label: `${OUTCOME[k].label} ${formatNumber(r.counts[k])}` })),
          ]} />
        )} />
        <DataTable rows={items.data?.data} loading={items.loading} error={items.error} onRetry={items.reload} rowKey={(x) => x.rawRecordId}
          onRowClick={(x) => x.tenderId && navigate(`/tenders/${x.tenderId}`)}
          columns={[
            { key: 'file', header: 'File #', className: 'whitespace-nowrap text-xs', render: (x) => <span title={x.document.name}>{x.document.name.slice(0, 28)}{x.document.name.length > 28 ? '…' : ''} <span className="text-fg-3">#{x.index}</span></span> },
            { key: 'title', header: 'Tender', className: 'max-w-[26rem]', render: (x) => (x.tenderId ? <span><span className="font-mono text-xs text-accent-text">{tenderCode(x.tenderId)}</span> <span className="line-clamp-1">{x.title}</span></span> : <span className="line-clamp-1 font-mono text-xs break-all text-fg-3">{x.noticeUrl}</span>) },
            { key: 'script', header: 'Script', priority: 3, render: (x) => x.scriptName },
            { key: 'ms', header: 'Time', priority: 4, align: 'right', render: (x) => (x.durationMs ? `${x.durationMs} ms` : '—') },
            { key: 'outcome', header: 'Outcome', render: (x) => <span className="inline-flex flex-col gap-0.5"><StatusBadge kind="outcome" value={x.outcome} />{x.error && <span className="max-w-xs truncate text-[0.7rem] text-bad" title={x.error}>{x.error}</span>}</span> },
          ]}
          cardTitle={(x) => (x.tenderId ? `${tenderCode(x.tenderId)} · ${x.title ?? ''}` : `${x.document.name} #${x.index}`)} cardBadge={(x) => <StatusBadge kind="outcome" value={x.outcome} />}
          footer={<Pagination meta={items.data?.meta} onPage={setPage} />} />
      </Card>

      <LogViewer runId={r.id} open={dialog === 'logs'} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'cancel'} onClose={() => setDialog(null)} title={`Cancel run #${r.id}?`} tone="danger" confirmLabel="Cancel run"
        description="Records in progress finish first, so the ledger stays exact. Unprocessed records remain pending and can be retried." onConfirm={cancel} />
      <ConfirmDialog open={dialog === 'retry'} onClose={() => setDialog(null)} title="Retry failed and pending records?" confirmLabel="Queue retry"
        description="A new run processes only the records that failed or never started. Downloads that failed before are attempted again." onConfirm={retry} />
    </div>
  );
}
