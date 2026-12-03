import { useState } from 'react';
import { Bot, CheckCircle2, GitBranch, Pencil, PlusCircle, RefreshCw, Trash2, UserPlus, XCircle } from 'lucide-react';
import { api } from '../../../shared/api/api.js';
import { useApi } from '../../../shared/hooks/index.js';
import { formatDateTime, formatMoney, humanize } from '../../../shared/lib/format.js';
import { Card, CardBody, CardHeader, CopyButton, EmptyState, ErrorState, JsonViewer, KeyValueGrid, SegmentedControl, Skeleton } from '../../../shared/ui/index.js';

export function LotsTab({ tender: t }) {
  const lots = t.record.lot_details ?? [];
  if (!lots.length) return <Card><EmptyState title="No lots" description="The notice is not divided into lots, or the source does not publish them." /></Card>;
  return (
    <div className="space-y-4">
      {lots.map((lot, i) => (
        <Card key={i}>
          <CardHeader title={`Lot ${lot.lot_number ?? i + 1}${lot.lot_title ? ` · ${lot.lot_title}` : ''}`} subtitle={lot.lot_title_english && lot.lot_title_english !== lot.lot_title ? lot.lot_title_english : undefined} />
          <CardBody className="space-y-4">
            <KeyValueGrid columns={3} items={[
              { label: 'Estimated value', value: lot.lot_netbudget_lc ? formatMoney(lot.lot_netbudget_lc, t.currency) : null },
              { label: 'Quantity', value: [lot.lot_quantity, lot.lot_quantity_uom].filter(Boolean).join(' ') },
              { label: 'CPV', value: (lot.lot_cpv_codes ?? []).map((c) => c.lot_cpv_code).join(', ') },
              { label: 'Description', value: lot.lot_description_english ?? lot.lot_description, wide: true },
            ]} />
            {(lot.award_details ?? []).length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-fg-3"><th className="py-2 pr-3">Awarded to</th><th className="py-2 pr-3">Country</th><th className="py-2 pr-3">Award date</th><th className="py-2 text-right">Value</th></tr></thead>
                  <tbody>
                    {lot.award_details.map((a, k) => (
                      <tr key={k} className="border-t border-border">
                        <td className="py-2 pr-3 text-fg">{a.bidder_name ?? '—'}</td>
                        <td className="py-2 pr-3 text-fg-2">{a.bidder_country ?? '—'}</td>
                        <td className="py-2 pr-3 text-fg-2">{a.award_date ?? '—'}</td>
                        <td className="py-2 text-right text-fg tabular">{formatMoney(a.grossawardvaluelc ?? a.netawardvaluelc, t.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      ))}
    </div>
  );
}

export function JsonTab({ tender: t }) {
  const [mode, setMode] = useState('tree');
  const json = JSON.stringify(t.record, null, 2);
  return (
    <Card>
      <CardHeader title="Engine output record" subtitle="The schema.json-shaped record (notice_text omitted here - see the Notice text tab)"
        actions={<><SegmentedControl label="JSON view" value={mode} onChange={setMode} options={[{ value: 'tree', label: 'Tree' }, { value: 'raw', label: 'Raw' }]} /><CopyButton value={json} label="Copy JSON" /></>} />
      <CardBody className="max-h-[70vh] overflow-auto">
        {mode === 'tree' ? <JsonViewer value={t.record} /> : <pre className="font-mono text-xs whitespace-pre-wrap text-fg-2">{json}</pre>}
      </CardBody>
    </Card>
  );
}

const ACTION_ICON = { create: PlusCircle, edit: Pencil, apply_candidate: Pencil, approve: CheckCircle2, reject: XCircle, revalidate: RefreshCw,
  resolve_issue: CheckCircle2, assign: UserPlus, link_parent: GitBranch, reprocess: Bot, source_update: Bot, delete: Trash2, restore: PlusCircle };
const show = (v) => (v === undefined ? '' : v === null ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function HistoryTab({ tender: t }) {
  const history = useApi(() => api.tenders.history(t.id), [t.id]);
  if (history.error) return <Card><ErrorState problem={history.error} onRetry={history.reload} /></Card>;
  if (!history.data) return <Card className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</Card>;
  return (
    <Card>
      <CardHeader title="Revision history" subtitle="Every manual correction, decision and re-extraction - who, when, before and after." />
      <ol className="relative space-y-0 px-4 py-4 sm:px-6">
        {history.data.data.map((rev, i) => {
          const Icon = ACTION_ICON[rev.action] ?? Pencil;
          return (
            <li key={rev.id} className="relative flex gap-3 pb-5">
              {i < history.data.data.length - 1 && <span className="absolute top-8 bottom-0 left-4 w-px bg-border" aria-hidden />}
              <span className="relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-fg-3"><Icon className="size-4" /></span>
              <div className="min-w-0 flex-1 pt-1">
                <p className="text-sm text-fg"><span className="font-medium">{rev.by}</span> <span className="text-fg-3">{humanize(rev.action).toLowerCase()}</span>
                  {rev.field && <span className="font-mono text-xs text-fg-2"> · {rev.field}</span>}</p>
                <p className="text-xs text-fg-3">{formatDateTime(rev.at)}</p>
                {(rev.oldValue !== undefined || rev.newValue !== undefined) && rev.action !== 'create' && (
                  <div className="mt-1.5 grid gap-1 text-xs sm:grid-cols-2">
                    {rev.oldValue !== undefined && <p className="rounded bg-bad-soft px-2 py-1 break-words text-fg-2"><span className="font-semibold">Before:</span> {show(rev.oldValue).slice(0, 400)}</p>}
                    {rev.newValue !== undefined && <p className="rounded bg-ok-soft px-2 py-1 break-words text-fg-2"><span className="font-semibold">After:</span> {show(rev.newValue).slice(0, 400)}</p>}
                  </div>
                )}
                {rev.comment && <p className="mt-1.5 text-xs text-fg-2">“{rev.comment}”</p>}
                {rev.evidence && <p className="mt-1 text-xs text-fg-3">Evidence: {rev.evidence.documentName ?? 'document'}{rev.evidence.page ? `, page ${rev.evidence.page}` : ''}{rev.evidence.snippet ? ` - “${rev.evidence.snippet.slice(0, 160)}”` : ''}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
