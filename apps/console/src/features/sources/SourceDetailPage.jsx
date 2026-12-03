import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Activity, ArrowLeft, ExternalLink, Save } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { formatDateTime, formatNumber, humanize } from '../../shared/lib/format.js';
import { RankedBars } from '../../shared/ui/charts.jsx';
import {
  Button, Card, CardBody, CardHeader, ErrorState, Field, Input, KeyValueGrid, PageHeader, PageLoader, Select, StatCard, StatusBadge, Switch, Textarea,
} from '../../shared/ui/index.js';

export function SourceDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const { isAdmin, canOperate } = useAuth();
  const source = useApi(() => api.sources.get(id), [id]);
  const history = useApi(() => api.sources.healthHistory(id), [id]);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  usePage({ title: source.data?.displayName ?? 'Source', breadcrumbs: [{ label: 'Source Registry', to: '/sources' }], entity: { type: 'source', id } });
  useEffect(() => {
    if (source.data) setForm({ baseUrl: source.data.baseUrl ?? '', accessMethod: source.data.accessMethod, requiresRegion: source.data.requiresRegion ?? '',
      rateLimitPerMinute: source.data.rateLimitPerMinute ?? '', isActive: source.data.isActive, notes: source.data.notes ?? '' });
  }, [source.data]);

  if (source.error) return <Card><ErrorState problem={source.error} onRetry={source.reload} /></Card>;
  if (!source.data || !form) return <PageLoader />;
  const s = source.data;
  const save = async () => {
    setBusy(true);
    try {
      await api.sources.update(s.id, { baseUrl: form.baseUrl || null, accessMethod: form.accessMethod, requiresRegion: form.requiresRegion || null,
        rateLimitPerMinute: form.rateLimitPerMinute ? Number(form.rateLimitPerMinute) : null, isActive: form.isActive, notes: form.notes || null });
      toast.success('Source updated');
      source.reload();
    } catch (err) { toast.error('Could not save', err); } finally { setBusy(false); }
  };
  const check = async () => {
    try { const r = await api.sources.healthCheck(s.id); toast[r.ok ? 'success' : 'warning'](humanize(r.status), r.error ?? `${r.latencyMs} ms`); source.reload(); history.reload(); }
    catch (err) { toast.error('Health check failed', err); }
  };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));

  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <Link to="/sources" className="inline-flex items-center gap-1 text-sm text-fg-3 hover:text-fg"><ArrowLeft className="size-4" />Source Registry</Link>
      <PageHeader title={s.displayName} description={`Engine family ${s.family}${s.hasExtractor ? '' : ' · no extractor'}`}
        actions={(
          <>
            <StatusBadge kind="health" value={s.healthStatus} />
            {s.baseUrl && <a href={s.baseUrl} target="_blank" rel="noopener noreferrer nofollow"><Button variant="secondary" icon={ExternalLink}>Portal</Button></a>}
            {canOperate && s.baseUrl && <Button icon={Activity} onClick={check}>Check now</Button>}
          </>
        )} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Tenders" value={s.stats.tenders} />
        <StatCard label="Validated" value={s.stats.validated} hint={`${s.stats.validatedRate ?? 0}%`} tone="ok" />
        <StatCard label="In review" value={s.stats.review} tone="warn" />
        <StatCard label="Records received" value={s.stats.recordsReceived} />
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title="Why its tenders wait for review" />
          <CardBody>{s.reviewReasons.length ? <RankedBars items={s.reviewReasons.map((r) => ({ key: r.reason, value: r.count }))} formatLabel={humanize} />
            : <p className="text-sm text-fg-3">No open review reasons.</p>}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Attachment outcomes" subtitle="Only for portals whose attachments the engine reads" />
          <CardBody>{s.attachmentStatuses.length ? <RankedBars items={s.attachmentStatuses.map((r) => ({ key: r.status, value: r.count }))} formatLabel={humanize} />
            : <p className="text-sm text-fg-3">The engine does not process attachments for this portal.</p>}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Health history" subtitle="Server-side GET of the portal home page" />
          <ul className="max-h-72 divide-y divide-border overflow-y-auto text-sm">
            {(history.data?.data ?? []).length === 0 && <li className="px-5 py-4 text-fg-3">No checks yet.</li>}
            {(history.data?.data ?? []).map((h) => (
              <li key={h.CheckedAt} className="flex items-center justify-between gap-3 px-5 py-2">
                <span className="text-xs text-fg-2">{formatDateTime(h.CheckedAt)}</span>
                <span className="text-xs text-fg-3 tabular">{h.HttpStatus ? `HTTP ${h.HttpStatus}` : h.Error?.slice(0, 40)} · {formatNumber(h.LatencyMs)} ms</span>
                <StatusBadge kind="health" value={h.Ok ? 'healthy' : 'down'} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card>
        <CardHeader title="Access & settings" subtitle={isAdmin ? 'Administrators can change how PRISM treats this portal.' : 'Read-only'} />
        <CardBody>
          {isAdmin ? (
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Portal URL (health checks)">{(fid) => <Input id={fid} type="url" value={form.baseUrl} onChange={set('baseUrl')} />}</Field>
              <Field label="Access method" hint="Prefer an official API or RSS feed where the portal offers one.">{(fid) => (
                <Select id={fid} value={form.accessMethod} onChange={set('accessMethod')}>
                  <option value="scraper_export">Scraper export</option><option value="official_api">Official API</option><option value="rss">RSS feed</option><option value="mirror">Document mirror</option>
                </Select>
              )}</Field>
              <Field label="Geo restriction" hint="e.g. FR - documents where the portal is only reachable from one country">{(fid) => <Input id={fid} value={form.requiresRegion} onChange={set('requiresRegion')} />}</Field>
              <Field label="Polite rate limit (requests / minute)">{(fid) => <Input id={fid} type="number" min="1" value={form.rateLimitPerMinute} onChange={set('rateLimitPerMinute')} />}</Field>
              <Field label="Notes" className="md:col-span-2">{(fid) => <Textarea id={fid} rows={3} value={form.notes} onChange={set('notes')} />}</Field>
              <div className="md:col-span-2"><Switch label="Active" description="Inactive portals are excluded from scheduled health checks." checked={form.isActive} onChange={set('isActive')} /></div>
              <div className="flex justify-end md:col-span-2"><Button icon={Save} loading={busy} onClick={save}>Save</Button></div>
            </div>
          ) : (
            <KeyValueGrid items={[{ label: 'Portal URL', value: s.baseUrl }, { label: 'Access method', value: humanize(s.accessMethod) },
              { label: 'Geo restriction', value: s.requiresRegion }, { label: 'Rate limit', value: s.rateLimitPerMinute }, { label: 'Notes', value: s.notes, wide: true }]} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
