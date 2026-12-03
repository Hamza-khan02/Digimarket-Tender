import { useNavigate } from 'react-router-dom';
import { BellRing, Star, StarOff } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { daysUntil, formatMoney, formatPortalDate, formatRelative, tenderCode } from '../../shared/lib/format.js';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, InlineAlert, PageHeader, StatusBadge } from '../../shared/ui/index.js';

export function WatchlistPage() {
  usePage({ title: 'Watchlist', breadcrumbs: [{ label: 'Tenders' }] });
  const navigate = useNavigate();
  const toast = useToast();
  const list = useApi(() => api.workspace.watchlist(), []);
  const unwatch = async (t) => {
    await api.workspace.unwatch(t.Id);
    list.setData((d) => ({ data: d.data.filter((x) => x.Id !== t.Id) }));
    toast.success('Removed from watchlist', tenderCode(t.Id));
  };
  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <PageHeader title="Watchlist" description="Tenders you follow. You get a 'closing soon' alert before each deadline - set how many days ahead in Settings → Notifications." />
      <InlineAlert tone="info" icon={BellRing}>Star a tender in the registry or on its page to watch it.</InlineAlert>
      <Card className="overflow-hidden">
        <DataTable rows={list.data?.data} loading={list.loading} error={list.error} onRetry={list.reload} rowKey={(t) => t.Id}
          onRowClick={(t) => navigate(`/tenders/${t.Id}`)}
          empty={<EmptyState icon={Star} title="Your watchlist is empty" description="Star tenders you want to follow." action={<Button onClick={() => navigate('/tenders')}>Browse tenders</Button>} />}
          columns={[
            { key: 'title', header: 'Tender', className: 'max-w-[30rem]', render: (t) => <div><p className="line-clamp-2 font-medium text-fg">{t.Title}</p><p className="text-xs text-fg-3">{tenderCode(t.Id)} · {t.SourceName}</p></div> },
            { key: 'org', header: 'Organization', priority: 3, render: (t) => <span className="line-clamp-1">{t.OrganizationName ?? '—'}</span> },
            { key: 'closing', header: 'Closing', render: (t) => {
              const d = daysUntil(t.NoticeDeadline);
              return <span className="inline-flex flex-col">{formatPortalDate(t.NoticeDeadline, { time: false })}{d !== null && <Badge tone={d < 0 ? 'neutral' : d <= 3 ? 'warn' : 'info'}>{d < 0 ? 'closed' : d === 0 ? 'today' : `${d} days`}</Badge>}</span>;
            } },
            { key: 'value', header: 'Value', align: 'right', priority: 2, render: (t) => formatMoney(t.EstAmount, t.Currency) },
            { key: 'status', header: 'Status', render: (t) => <StatusBadge value={t.Status} /> },
            { key: 'since', header: 'Watched', priority: 4, render: (t) => formatRelative(t.WatchedAt) },
            { key: 'x', header: <span className="sr-only">Remove</span>, render: (t) => <IconButton icon={StarOff} size="sm" label="Stop watching" onClick={(e) => { e.stopPropagation(); unwatch(t); }} /> },
          ]}
          cardTitle={(t) => t.Title} cardBadge={(t) => <StatusBadge value={t.Status} />}
          cardMeta={(t) => [<span key="c">{tenderCode(t.Id)}</span>, <span key="d">closes {formatPortalDate(t.NoticeDeadline, { time: false })}</span>]} />
      </Card>
    </div>
  );
}
