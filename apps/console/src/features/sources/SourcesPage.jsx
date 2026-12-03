import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Globe2, MapPin, Paperclip, RefreshCw } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { formatNumber, formatRelative, humanize } from '../../shared/lib/format.js';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, ProgressBar, SkeletonCards, StatusBadge } from '../../shared/ui/index.js';

export function SourcesPage() {
  usePage({ title: 'Source Registry' });
  const toast = useToast();
  const { canOperate, isAdmin } = useAuth();
  const sources = useApi(() => api.sources.list(), []);
  const [checking, setChecking] = useState(null);

  const check = async (s) => {
    setChecking(s.id);
    try {
      const r = await api.sources.healthCheck(s.id);
      toast[r.ok ? 'success' : 'warning'](`${s.displayName}: ${r.status}`, r.ok ? `HTTP ${r.httpStatus} in ${r.latencyMs} ms` : r.error);
      sources.reload();
    } catch (err) { toast.error('Health check failed', err); } finally { setChecking(null); }
  };
  const sync = async () => {
    try { const r = await api.sources.sync(); toast.success('Registry synced from the engine profiles', `${r.synced} profile(s), ${r.created} new`); sources.reload(); }
    catch (err) { toast.error('Sync failed', err); }
  };

  return (
    <div className="mx-auto max-w-[110rem] space-y-5">
      <PageHeader title="Source Registry" description="The procurement portals the engine understands. Health checks run from the server through the egress guard; access is via your scrapers' exports."
        actions={isAdmin && <Button variant="secondary" icon={RefreshCw} onClick={sync}>Sync from engine profiles</Button>} />
      {sources.error ? <Card><ErrorState problem={sources.error} onRetry={sources.reload} /></Card>
        : !sources.data ? <SkeletonCards count={6} className="sm:grid-cols-2 xl:grid-cols-3" />
          : !sources.data.data.length ? <Card><EmptyState icon={Globe2} title="No sources registered" /></Card>
            : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {sources.data.data.map((s) => (
                  <Card key={s.id} className="flex flex-col p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link to={`/sources/${s.id}`} className="text-base font-semibold text-fg hover:underline">{s.displayName}</Link>
                        <p className="mt-0.5 font-mono text-xs text-fg-3">{s.family}</p>
                      </div>
                      <StatusBadge kind="health" value={s.healthStatus} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {s.countryCode && <Badge icon={MapPin}>{s.countryCode}</Badge>}
                      {s.defaultCurrency && <Badge>{s.defaultCurrency}</Badge>}
                      {s.defaultLanguage && <Badge>{s.defaultLanguage}</Badge>}
                      <Badge tone="accent">{humanize(s.accessMethod)}</Badge>
                      {s.attachmentRole && <Badge icon={Paperclip}>{s.attachmentRole === 'nit_pdf' ? 'NIT PDF' : 'BOQ ZIP'}</Badge>}
                      {!s.isActive && <Badge tone="bad">inactive</Badge>}
                    </div>
                    {s.requiresRegion && <p className="mt-2 text-xs text-warn">Geo-restricted: reachable from {s.requiresRegion} only</p>}
                    <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-surface-2 py-2"><dt className="text-[0.68rem] text-fg-3">Tenders</dt><dd className="text-sm font-semibold text-fg tabular">{formatNumber(s.stats.tenders)}</dd></div>
                      <div className="rounded-lg bg-surface-2 py-2"><dt className="text-[0.68rem] text-fg-3">In review</dt><dd className="text-sm font-semibold text-fg tabular">{formatNumber(s.stats.review)}</dd></div>
                      <div className="rounded-lg bg-surface-2 py-2"><dt className="text-[0.68rem] text-fg-3">Attach. issues</dt><dd className="text-sm font-semibold text-fg tabular">{formatNumber(s.stats.attachmentIssues)}</dd></div>
                    </dl>
                    <div className="mt-4">
                      <div className="mb-1 flex justify-between text-xs text-fg-3"><span>Validated</span><span className="tabular">{s.stats.validatedRate ?? 0}%</span></div>
                      <ProgressBar value={s.stats.validatedRate ?? 0} tone="ok" label={`${s.displayName} validated rate`} />
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-2 pt-5 text-xs text-fg-3">
                      <span>{s.lastHealthCheckAt ? `Checked ${formatRelative(s.lastHealthCheckAt)}${s.lastLatencyMs ? ` · ${s.lastLatencyMs} ms` : ''}` : 'Never checked'}</span>
                      {canOperate && s.baseUrl && <Button size="xs" variant="secondary" icon={Activity} loading={checking === s.id} onClick={() => check(s)}>Check now</Button>}
                    </div>
                  </Card>
                ))}
              </div>
            )}
    </div>
  );
}
