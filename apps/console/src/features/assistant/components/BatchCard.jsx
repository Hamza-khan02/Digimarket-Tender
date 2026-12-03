/** Progress and outcome of a multi-record scraper file processed by the assistant. */
import { useState } from 'react';
import { Download, Layers } from 'lucide-react';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { Badge, Button, ProgressBar } from '../../../shared/ui/index.js';
import { formatCost } from '../lib/format.js';

export function BatchCard({ batch }) {
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);
  const running = batch.status === 'running' || batch.status === 'queued';
  const download = async () => {
    setDownloading(true);
    try {
      await api.assistant.downloadBatch(batch.id);
    } catch (err) {
      toast.error('Download failed', err);
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-4" data-testid="batch-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Layers className="size-4 text-fg-3" aria-hidden />
        <span className="font-medium text-fg">Batch</span>
        <span className="text-fg-2 tabular">{batch.done}/{batch.total} records{batch.duplicates ? ` · ${batch.duplicates} duplicates removed` : ''}</span>
        <Badge className="ml-auto" tone={running ? 'info' : batch.status === 'done' ? 'ok' : 'warn'}>{batch.status}</Badge>
      </div>
      <div className="mt-3"><ProgressBar value={batch.done} max={batch.total || 1} label={`${batch.done} of ${batch.total} records processed`} /></div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
        <span><b className="text-ok tabular">{batch.valid}</b> valid</span>
        <span><b className="text-warn tabular">{batch.review}</b> review</span>
        {batch.failed > 0 && <span><b className="text-bad tabular">{batch.failed}</b> failed</span>}
        {batch.skipped > 0 && <span>{batch.skipped} skipped (cost cap)</span>}
        <span>AI cost {formatCost(batch.cost_usd)}</span>
      </div>
      {batch.performance && (
        <p className="mt-2 text-xs text-fg-3" data-testid="batch-performance">
          {batch.performance.seconds}s · {batch.performance.records_per_minute ?? '-'} records/min · {batch.performance.workers} workers
          {Object.keys(batch.performance.attachments ?? {}).length > 0 && ` · attachments: ${Object.entries(batch.performance.attachments).map(([s, n]) => `${n} ${s}`).join(', ')}`}
        </p>
      )}
      {batch.top_review_reasons?.length > 0 && (
        <p className="mt-2 text-xs text-fg-3">Top review reasons: {batch.top_review_reasons.map(([reason, n]) => `${reason} ×${n}`).join(', ')}</p>
      )}
      {batch.error && <p className="mt-2 text-xs text-bad">{batch.error}</p>}
      {batch.download_ready && (
        <Button className="mt-3" variant="secondary" size="sm" icon={Download} loading={downloading} onClick={download}>Download valid / review JSON (zip)</Button>
      )}
    </div>
  );
}
