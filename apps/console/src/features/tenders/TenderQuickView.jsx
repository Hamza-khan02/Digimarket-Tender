/** Slide-out quick view: the key facts of a tender without leaving the list. */
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ExternalLink, Paperclip } from 'lucide-react';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { formatMoney, formatPortalDate, humanize, tenderCode } from '../../shared/lib/format.js';
import { REASON_HELP } from '../../shared/lib/status.js';
import { Button, Drawer, ErrorState, KeyValueGrid, Skeleton, StatusBadge } from '../../shared/ui/index.js';

export function TenderQuickView({ id, onClose }) {
  const navigate = useNavigate();
  const tender = useApi(() => api.tenders.get(id), [id], { enabled: Boolean(id), keepPrevious: false });
  const t = tender.data;
  const openIssues = t?.issues.filter((i) => !i.resolved && i.severity === 'review') ?? [];
  return (
    <Drawer open={Boolean(id)} onClose={onClose} title={t ? tenderCode(t.id) : 'Tender'} subtitle={t?.source?.name}
      actions={t && <StatusBadge value={t.status} />}
      footer={t && (
        <>
          {t.status === 'review' && <Button variant="secondary" onClick={() => navigate(`/tenders/${t.id}?tab=review`)}>Review</Button>}
          <Button iconRight={ExternalLink} onClick={() => navigate(`/tenders/${t.id}`)}>Open tender</Button>
        </>
      )}>
      {tender.error ? <ErrorState problem={tender.error} onRetry={tender.reload} compact />
        : !t ? <div className="space-y-3">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          : (
            <div className="space-y-6">
              <div>
                <h3 className="text-base leading-snug font-semibold text-fg">{t.title}</h3>
                {t.localTitle && t.localTitle !== t.title && <p className="mt-1 text-sm text-fg-3" lang={t.language?.toLowerCase()}>{t.localTitle}</p>}
              </div>
              <KeyValueGrid items={[
                { label: 'Organization', value: t.organization, wide: true },
                { label: 'Reference', value: t.reference, mono: true },
                { label: 'Estimated value', value: formatMoney(t.estimatedValue, t.currency) },
                { label: 'Published', value: formatPortalDate(t.publishedAt) },
                { label: 'Closing', value: `${formatPortalDate(t.closingAt)}${t.isDeadlineAssumed ? ' (assumed)' : ''}` },
                { label: 'EMD', value: t.record.earnest_money_deposit },
                { label: 'Contract duration', value: t.record.contract_duration },
                { label: 'CPV codes', value: t.cpvs.join(', '), wide: true },
              ]} />
              {openIssues.length > 0 && (
                <div>
                  <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-fg"><AlertTriangle className="size-4 text-warn" />Why it is in review</p>
                  <ul className="space-y-2">
                    {openIssues.map((issue) => (
                      <li key={issue.id} className="rounded-lg border border-warn/30 bg-warn-soft/50 px-3 py-2 text-sm">
                        <p className="font-medium text-fg">{humanize(issue.reason)} <span className="font-mono text-xs text-fg-3">· {issue.path ?? issue.field}</span></p>
                        <p className="mt-0.5 text-xs text-fg-2">{issue.detail ?? REASON_HELP[issue.reason]}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {t.attachments.length > 0 && (
                <div>
                  <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-fg"><Paperclip className="size-4" />Attachments</p>
                  <ul className="space-y-1.5">
                    {t.attachments.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate text-fg-2">{a.fileName ?? a.url}</span>
                        <StatusBadge kind="attachment" value={a.status} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
    </Drawer>
  );
}
