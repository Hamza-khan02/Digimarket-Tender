import { lazy, Suspense, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Braces, ClipboardCheck, ExternalLink, FileText, GitCompare, History, Layers, MessageSquare, MoreHorizontal,
  Paperclip, RefreshCw, Star, Trash2, UserPlus, Users,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useRealtime, useRealtimeEvent } from '../../app/providers/RealtimeProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { cn, formatMoney, formatPortalDate, tenderCode } from '../../shared/lib/format.js';
import {
  Avatar, Badge, Button, Card, ConfirmDialog, ErrorState, Field, InlineAlert, Menu, Modal, PageLoader, Select, StatusBadge, Tabs, Input,
} from '../../shared/ui/index.js';
import { ClosingCell } from './TendersPage.jsx';
import { OverviewTab } from './tabs/OverviewTab.jsx';

const ReviewTab = lazy(() => import('./tabs/ReviewTab.jsx').then((m) => ({ default: m.ReviewTab })));
const AttachmentsTab = lazy(() => import('./tabs/AttachmentsTab.jsx').then((m) => ({ default: m.AttachmentsTab })));
const NoticeTextTab = lazy(() => import('./tabs/NoticeTextTab.jsx').then((m) => ({ default: m.NoticeTextTab })));
const LotsTab = lazy(() => import('./tabs/RecordTabs.jsx').then((m) => ({ default: m.LotsTab })));
const JsonTab = lazy(() => import('./tabs/RecordTabs.jsx').then((m) => ({ default: m.JsonTab })));
const HistoryTab = lazy(() => import('./tabs/RecordTabs.jsx').then((m) => ({ default: m.HistoryTab })));
const CommentsTab = lazy(() => import('./tabs/CommentsTab.jsx').then((m) => ({ default: m.CommentsTab })));

function AssignDialog({ tender, open, onClose, onDone }) {
  const directory = useApi(() => api.users.directory(), [], { enabled: open });
  const [userId, setUserId] = useState(tender.assignee?.id ? String(tender.assignee.id) : '');
  const [due, setDue] = useState(tender.assignee?.dueAt ? tender.assignee.dueAt.slice(0, 10) : '');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async () => {
    setBusy(true);
    try {
      await api.tenders.assign(tender.id, userId ? Number(userId) : null, due || null);
      toast.success(userId ? 'Assigned' : 'Unassigned', tenderCode(tender.id));
      onDone();
      onClose();
    } catch (err) {
      toast.error('Could not assign', err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Assign for review" size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Reviewer">{(id) => (
          <Select id={id} value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Unassigned</option>
            {(directory.data?.data ?? []).filter((u) => u.role !== 'Viewer').map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.role})</option>)}
          </Select>
        )}</Field>
        <Field label="Due date (optional)">{(id) => <Input id={id} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

export function TenderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'overview';
  const { canOperate, isAdmin } = useAuth();
  const toast = useToast();
  const { viewers } = useRealtime();
  const tender = useApi(() => api.tenders.get(id), [id]);
  const [dialog, setDialog] = useState(null);
  const t = tender.data;

  usePage({
    title: t ? `${tenderCode(t.id)} · ${(t.title ?? '').slice(0, 60)}` : 'Tender',
    breadcrumbs: [{ label: 'Tenders', to: '/tenders' }],
    entity: { type: 'tender', id },
    editing: tab === 'review',
  });
  useRealtimeEvent('run.finished', () => tender.reload());

  if (tender.error) return <Card><ErrorState problem={tender.error} onRetry={tender.reload} /></Card>;
  if (!t) return <PageLoader />;

  const openIssues = t.issues.filter((i) => !i.resolved && i.severity === 'review');
  const sourceChanged = openIssues.find((i) => i.reason === 'source_changed_after_manual_review');
  const setTab = (value) => setParams((p) => { const next = new URLSearchParams(p); next.set('tab', value); return next; }, { replace: true });

  const toggleWatch = async () => {
    await (t.watched ? api.workspace.unwatch(t.id) : api.workspace.watch(t.id));
    tender.setData((d) => ({ ...d, watched: !d.watched }));
  };
  const reprocess = async (refresh) => {
    const result = await api.tenders.reprocess(t.id, refresh);
    toast.success('Reprocessing queued', `Run #${result.runId}`, { action: { label: 'Open run', onClick: () => navigate(`/pipeline/runs/${result.runId}`) } });
  };
  const remove = async () => {
    await api.tenders.remove(t.id);
    toast.success('Tender deleted', tenderCode(t.id));
    navigate('/tenders');
  };

  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <button type="button" onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-sm text-fg-3 hover:text-fg"><ArrowLeft className="size-4" />Back</button>

      <Card className="p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-fg-3">{tenderCode(t.id)}</span>
              <StatusBadge value={t.status} />
              {t.source && <Badge>{t.source.name}</Badge>}
              <Badge>{t.docKind.toUpperCase()}</Badge>
              {t.language && <Badge tone={t.language !== 'EN' ? 'accent' : 'neutral'}>{t.language}</Badge>}
              {t.isManual && <Badge tone="info">Manual</Badge>}
              {t.edited && <Badge tone="info">Edited</Badge>}
            </div>
            <h1 className="mt-2 text-lg leading-snug font-semibold text-fg sm:text-xl">{t.title}</h1>
            {t.organization && <p className="mt-1 text-sm text-fg-3">{t.organization}</p>}
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-fg-3">Estimated value</dt><dd className="mt-0.5 font-semibold text-fg">{formatMoney(t.estimatedValue, t.currency)}</dd></div>
              <div><dt className="text-xs text-fg-3">Published</dt><dd className="mt-0.5 text-fg">{formatPortalDate(t.publishedAt, { time: false })}</dd></div>
              <div><dt className="text-xs text-fg-3">Closing</dt><dd className="mt-0.5 text-fg"><ClosingCell tender={t} /></dd></div>
              <div><dt className="text-xs text-fg-3">Reference</dt><dd className="mt-0.5 font-mono text-xs break-all text-fg">{t.reference ?? '—'}</dd></div>
            </dl>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <Button variant="secondary" icon={Star} onClick={toggleWatch} className={cn(t.watched && '[&_svg]:fill-current [&_svg]:text-warn')}>{t.watched ? 'Watching' : 'Watch'}</Button>
            {t.noticeUrl && <a href={t.noticeUrl} target="_blank" rel="noopener noreferrer nofollow"><Button variant="secondary" icon={ExternalLink}>Portal</Button></a>}
            {canOperate && t.status !== 'approved' && <Button icon={ClipboardCheck} onClick={() => setTab('review')}>{t.status === 'review' ? 'Review' : 'Edit'}</Button>}
            {canOperate && (
              <Menu items={[
                { label: t.assignee ? `Assigned to ${t.assignee.name}…` : 'Assign…', icon: UserPlus, onClick: () => setDialog('assign') },
                t.capabilities.reprocess && { label: 'Reprocess with the engine', icon: RefreshCw, onClick: () => reprocess(false) },
                t.capabilities.attachmentActions && { label: 'Reprocess + re-download attachments', icon: Paperclip, onClick: () => reprocess(true) },
                isAdmin && 'divider',
                isAdmin && { label: 'Delete tender', icon: Trash2, danger: true, onClick: () => setDialog('delete') },
              ]} trigger={({ toggle }) => <Button variant="secondary" icon={MoreHorizontal} onClick={toggle} aria-label="More actions" />} />
            )}
          </div>
        </div>
        {viewers.length > 0 && (
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
            <Users className="size-4" aria-hidden />
            <div className="flex -space-x-2">{viewers.slice(0, 3).map((v) => <Avatar key={v.key} name={v.name} size="sm" />)}</div>
            <span className="text-fg-2">Also viewing: <strong className="text-fg">{viewers.map((v) => v.name).join(', ')}</strong>
              {viewers.some((v) => v.editing) && <span className="ml-1 font-medium text-warn">· someone is editing - your save will be checked for conflicts</span>}</span>
          </div>
        )}
      </Card>

      {sourceChanged && (
        <InlineAlert tone="warn" icon={GitCompare} title="The source changed after a manual review"
          action={<Button size="sm" variant="secondary" onClick={() => setTab('overview')}>Compare results</Button>}>
          {sourceChanged.detail}
        </InlineAlert>
      )}
      {t.corrigendumPending && <InlineAlert tone="info" icon={AlertTriangle} title="Corrigendum received">An amendment was published for this tender; its attachments were queued for re-check.</InlineAlert>}

      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'overview', label: 'Overview', icon: FileText },
        canOperate && { value: 'review', label: 'Review & edit', icon: ClipboardCheck, count: openIssues.length || undefined },
        { value: 'lots', label: 'Lots & awards', icon: Layers, count: t.record.lot_details?.length || undefined },
        { value: 'attachments', label: 'Attachments', icon: Paperclip, count: t.attachments.length || undefined },
        { value: 'notice', label: 'Notice text', icon: FileText },
        { value: 'comments', label: 'Comments', icon: MessageSquare },
        { value: 'history', label: 'History', icon: History },
        { value: 'json', label: 'JSON', icon: Braces },
      ]} />

      <Suspense fallback={<PageLoader />}>
        {tab === 'overview' && <OverviewTab tender={t} onChanged={tender.reload} />}
        {tab === 'review' && canOperate && <ReviewTab tender={t} onChanged={tender.reload} />}
        {tab === 'lots' && <LotsTab tender={t} />}
        {tab === 'attachments' && <AttachmentsTab tender={t} onChanged={tender.reload} />}
        {tab === 'notice' && <NoticeTextTab tender={t} />}
        {tab === 'comments' && <CommentsTab tender={t} />}
        {tab === 'history' && <HistoryTab tender={t} />}
        {tab === 'json' && <JsonTab tender={t} />}
      </Suspense>

      {dialog === 'assign' && <AssignDialog tender={t} open onClose={() => setDialog(null)} onDone={tender.reload} />}
      <ConfirmDialog open={dialog === 'delete'} onClose={() => setDialog(null)} title={`Delete ${tenderCode(t.id)}?`} tone="danger" confirmLabel="Delete"
        description="Soft delete: the tender leaves every list; its history and the audit trail are kept." onConfirm={remove} />
    </div>
  );
}
