import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BadgeCheck, Bookmark, CalendarClock, Check, ChevronDown, Download, FileJson, FileSpreadsheet, FileStack, Paperclip, Pencil, RefreshCw, Share2, Star, Trash2, UserPlus, XCircle,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useQueryState } from '../../shared/hooks/index.js';
import { cn, daysUntil, formatMoney, formatPortalDate, tenderCode } from '../../shared/lib/format.js';
import {
  Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Menu, Modal, PageHeader, Pagination, Select, StatusBadge, Input,
} from '../../shared/ui/index.js';
import { TenderFilters } from './TenderFilters.jsx';
import { TenderQuickView } from './TenderQuickView.jsx';

const DEFAULTS = { page: '1', pageSize: '25', sort: 'published', order: 'desc' };

export function ClosingCell({ tender }) {
  if (!tender.closingAt) return <span className="text-fg-3">—</span>;
  const days = daysUntil(tender.closingAt);
  return (
    <span className="inline-flex flex-col">
      <span className="whitespace-nowrap">{formatPortalDate(tender.closingAt, { time: false })}</span>
      <span className="flex flex-wrap gap-1">
        {tender.isDeadlineAssumed && <Badge tone="neutral" title="No deadline on the notice: publish date + 15 days (client rule)">assumed</Badge>}
        {days !== null && days >= 0 && days <= 7 && tender.status !== 'rejected' && <Badge tone="warn" icon={CalendarClock}>{days === 0 ? 'today' : `${days}d left`}</Badge>}
      </span>
    </span>
  );
}

function SavedViews({ page, filters, apply }) {
  const toast = useToast();
  const views = useApi(() => api.workspace.views(page), [page]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const save = async () => {
    await api.workspace.saveView({ page, name, state: filters, isShared: shared });
    toast.success('View saved', name);
    setNaming(false); setName(''); views.reload();
  };
  const items = [
    ...(views.data?.data ?? []).map((v) => ({ label: `${v.name}${v.isShared && !v.mine ? ` · ${v.ownerName}` : ''}`, icon: v.isShared ? Share2 : Bookmark, onClick: () => apply(v.state) })),
    (views.data?.data ?? []).length ? 'divider' : null,
    { label: 'Save current view…', icon: Check, onClick: () => setNaming(true) },
    { label: 'Copy link to this view', icon: Share2, onClick: async () => { await navigator.clipboard.writeText(window.location.href); toast.success('Link copied'); } },
  ];
  return (
    <>
      <Menu items={items} trigger={({ toggle }) => <Button variant="secondary" icon={Bookmark} iconRight={ChevronDown} onClick={toggle}>Views</Button>} />
      <Modal open={naming} onClose={() => setNaming(false)} title="Save view" size="sm"
        footer={<><Button variant="secondary" onClick={() => setNaming(false)}>Cancel</Button><Button onClick={save} disabled={!name.trim()}>Save</Button></>}>
        <Field label="Name">{(id) => <Input id={id} value={name} autoFocus maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Indian works over 1 crore" />}</Field>
        <label className="mt-3 flex items-center gap-2 text-sm text-fg-2"><input type="checkbox" className="accent-[var(--accent)]" checked={shared} onChange={(e) => setShared(e.target.checked)} />Share with the team</label>
      </Modal>
    </>
  );
}

export function BulkActionBar({ selected, clear, onDone, isAdmin }) {
  const toast = useToast();
  const [dialog, setDialog] = useState(null);
  const [assignee, setAssignee] = useState('');
  const directory = useApi(() => api.users.directory(), [], { enabled: dialog === 'assign' });
  const ids = [...selected];
  const run = async (action, extra = {}) => {
    const result = await api.tenders.bulk({ action, ids, ...extra });
    if (action === 'reprocess') toast.success(`Reprocessing ${result.queued.length} tender(s)`, `Run #${result.runId} queued${result.skipped.length ? ` · ${result.skipped.length} skipped (manual)` : ''}`);
    else toast[result.skipped ? 'warning' : 'success'](`${result.succeeded} of ${ids.length} tender(s) updated`,
      result.skipped ? result.results.filter((r) => !r.ok).slice(0, 3).map((r) => `${tenderCode(r.id)}: ${r.detail}`).join(' · ') : undefined);
    clear();
    onDone();
  };
  if (!ids.length) return null;
  return (
    <div className="sticky bottom-20 z-10 sm:bottom-4">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 shadow-pop">
        <span className="px-1 text-sm font-medium text-fg">{ids.length} selected</span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" icon={BadgeCheck} onClick={() => setDialog('approve')}>Approve</Button>
          <Button size="sm" variant="secondary" icon={XCircle} onClick={() => setDialog('reject')}>Reject</Button>
          <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setDialog('assign')}>Assign</Button>
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setDialog('reprocess')}>Reprocess</Button>
          <a href={api.tenders.exportUrl({ format: 'xlsx', ids: ids.join(',') })}><Button size="sm" variant="secondary" icon={Download}>Export</Button></a>
          {isAdmin && <Button size="sm" variant="ghost" icon={Trash2} className="text-bad" onClick={() => setDialog('delete')}>Delete</Button>}
          <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
        </div>
      </div>
      <ConfirmDialog open={dialog === 'approve'} onClose={() => setDialog(null)} title={`Approve ${ids.length} tender(s)?`} confirmLabel="Approve"
        description="Tenders with schema errors are skipped. Open review issues are accepted on approval." onConfirm={() => run('approve')} />
      <ConfirmDialog open={dialog === 'reject'} onClose={() => setDialog(null)} title={`Reject ${ids.length} tender(s)?`} confirmLabel="Reject" tone="danger"
        requireReason reasonLabel="Reason (kept in the history of each tender)" onConfirm={(note) => run('reject', { note })} />
      <ConfirmDialog open={dialog === 'reprocess'} onClose={() => setDialog(null)} title={`Reprocess ${ids.length} tender(s)?`} confirmLabel="Queue run"
        description="The engine extracts them again. Manually edited tenders keep your edits; a different result is kept aside for comparison." onConfirm={() => run('reprocess')} />
      <ConfirmDialog open={dialog === 'delete'} onClose={() => setDialog(null)} title={`Delete ${ids.length} tender(s)?`} confirmLabel="Delete" tone="danger"
        description="Soft delete: the records disappear from all lists; the history and audit trail are kept." onConfirm={() => run('delete')} />
      <Modal open={dialog === 'assign'} onClose={() => setDialog(null)} title={`Assign ${ids.length} tender(s)`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
          <Button onClick={async () => { await run('assign', { userId: assignee ? Number(assignee) : null }); setDialog(null); }}>Assign</Button></>}>
        <Field label="Reviewer">{(id) => (
          <Select id={id} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Unassigned</option>
            {(directory.data?.data ?? []).filter((u) => u.role !== 'Viewer').map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.role})</option>)}
          </Select>
        )}</Field>
      </Modal>
    </div>
  );
}

export function TendersPage({ preset }) {
  const validated = preset === 'validated';
  usePage({ title: validated ? 'Validated Tenders' : 'Tender Registry', breadcrumbs: [{ label: 'Tenders' }] });
  const navigate = useNavigate();
  const { canOperate, isAdmin } = useAuth();
  const toast = useToast();
  const [filters, update, reset] = useQueryState(DEFAULTS);
  const [selected, setSelected] = useState(new Set());
  const [quick, setQuick] = useState(null);
  const sources = useApi(() => api.sources.list(), []);
  const params = useMemo(() => ({ ...filters, ...(validated ? { status: 'validated' } : {}) }), [filters, validated]);
  const list = useApi((signal) => api.tenders.list(params, signal), [JSON.stringify(params)]);
  const exportParams = { ...params, page: undefined, pageSize: undefined };

  const toggleWatch = async (t) => {
    await (t.watched ? api.workspace.unwatch(t.id) : api.workspace.watch(t.id));
    list.setData((d) => ({ ...d, data: d.data.map((x) => (x.id === t.id ? { ...x, watched: !t.watched } : x)) }));
    toast.success(t.watched ? 'Removed from watchlist' : 'Added to watchlist', tenderCode(t.id));
  };

  const columns = [
    { key: 'id', header: 'Tender ID', sortKey: 'id', className: 'whitespace-nowrap font-mono text-xs', render: (t) => (
      <span className="inline-flex items-center gap-1.5">
        <button type="button" onClick={(e) => { e.stopPropagation(); toggleWatch(t); }} aria-label={t.watched ? 'Unwatch' : 'Watch'} className="text-fg-3 hover:text-warn">
          <Star className={cn('size-3.5', t.watched && 'fill-current text-warn')} />
        </button>
        {tenderCode(t.id)}
      </span>
    ) },
    { key: 'title', header: 'Tender title', sortKey: 'title', className: 'min-w-[18rem] max-w-[28rem]', render: (t) => (
      <div className="min-w-0">
        <p className="line-clamp-2 font-medium text-fg">{t.title ?? '—'}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-fg-3">
          {t.language && t.language !== 'EN' && <Badge>{t.language}</Badge>}
          {t.edited && <Badge tone="info" icon={Pencil}>edited</Badge>}
          {t.attachmentStatus === 'failed' && <Badge tone="bad" icon={Paperclip}>attachment</Badge>}
          {t.assignee && <span>→ {t.assignee.name}</span>}
        </p>
      </div>
    ) },
    { key: 'organization', header: 'Organization', sortKey: 'organization', priority: 2, className: 'max-w-[16rem]', render: (t) => <span className="line-clamp-2">{t.organization ?? '—'}</span> },
    { key: 'source', header: 'Source portal', sortKey: 'source', priority: 3, className: 'whitespace-nowrap', render: (t) => t.source?.name ?? t.scriptName },
    { key: 'reference', header: 'Reference', sortKey: 'reference', priority: 3, className: 'max-w-[10rem] font-mono text-xs', render: (t) => <span className="line-clamp-2 break-all">{t.reference ?? '—'}</span> },
    { key: 'published', header: 'Published', sortKey: 'published', priority: 4, className: 'whitespace-nowrap', render: (t) => formatPortalDate(t.publishedAt, { time: false }) },
    { key: 'closing', header: 'Closing', sortKey: 'closing', priority: 2, render: (t) => <ClosingCell tender={t} /> },
    { key: 'value', header: 'Estimated value', sortKey: 'value', align: 'right', priority: 2, className: 'whitespace-nowrap', render: (t) => formatMoney(t.estimatedValue, t.currency) },
    { key: 'status', header: 'Status', sortKey: 'status', render: (t) => (
      <span className="inline-flex flex-col items-start gap-1">
        <StatusBadge value={t.status} />
        {t.status === 'review' && t.openIssues > 0 && <span className="text-[0.7rem] text-fg-3">{t.openIssues} open issue{t.openIssues > 1 ? 's' : ''}</span>}
      </span>
    ) },
    { key: 'actions', header: <span className="sr-only">Actions</span>, render: (t) => (
      <Menu items={[
        { label: 'Quick view', onClick: () => setQuick(t.id) },
        { label: 'Open', onClick: () => navigate(`/tenders/${t.id}`) },
        canOperate && t.status === 'review' && { label: 'Review', onClick: () => navigate(`/tenders/${t.id}?tab=review`) },
        { label: t.watched ? 'Remove from watchlist' : 'Add to watchlist', onClick: () => toggleWatch(t) },
      ]} trigger={({ toggle }) => (
        <button type="button" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={`Actions for ${tenderCode(t.id)}`}
          className="rounded-md px-2 py-1 text-fg-3 hover:bg-surface-3 hover:text-fg">•••</button>
      )} />
    ) },
  ];

  return (
    <div className="mx-auto max-w-[110rem] space-y-5">
      <PageHeader
        title={validated ? 'Validated Tenders' : 'Tender Registry'}
        description={validated
          ? 'Tenders that pass the client schema and business rules - automatically valid or approved by a reviewer. Ready for the S3 hand-off.'
          : 'Every tender extracted by the engine or created manually. Search, filter, sort and act on them.'}
        actions={(
          <>
            <SavedViews page={validated ? 'validated' : 'tenders'} filters={filters} apply={(state) => { reset(); update(state); }} />
            <Menu items={[
              { label: 'Excel (.xlsx)', icon: FileSpreadsheet, onClick: () => window.location.assign(api.tenders.exportUrl({ ...exportParams, format: 'xlsx' })) },
              { label: 'CSV', icon: FileSpreadsheet, onClick: () => window.location.assign(api.tenders.exportUrl({ ...exportParams, format: 'csv' })) },
              { label: 'Engine JSON (out/valid format)', icon: FileJson, onClick: () => window.location.assign(api.tenders.exportUrl({ ...exportParams, format: 'json' })) },
            ]} trigger={({ toggle }) => <Button variant="secondary" icon={Download} iconRight={ChevronDown} onClick={toggle}>Export</Button>} />
          </>
        )}
      />

      <TenderFilters filters={filters} update={update} reset={reset} sources={sources.data?.data ?? []} showStatus={!validated} />

      <Card className="overflow-hidden">
        <DataTable
          columns={columns}
          rows={list.data?.data}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          sort={filters.sort}
          order={filters.order}
          onSort={(sort, order) => update({ sort, order }, { resetPage: false })}
          onRowClick={(t) => setQuick(t.id)}
          selectable={canOperate}
          selected={selected}
          onSelectedChange={setSelected}
          caption="Tenders"
          cardTitle={(t) => t.title ?? tenderCode(t.id)}
          cardBadge={(t) => <StatusBadge value={t.status} />}
          cardMeta={(t) => [
            <span key="c" className="font-mono">{tenderCode(t.id)}</span>,
            <span key="s">{t.source?.name ?? t.scriptName}</span>,
            t.closingAt && <span key="d">closes {formatPortalDate(t.closingAt, { time: false })}</span>,
            t.estimatedValue && <span key="v">{formatMoney(t.estimatedValue, t.currency)}</span>,
          ]}
          empty={<EmptyState icon={FileStack} title={filters.q || Object.keys(filters).length > 4 ? 'No tenders match these filters' : 'No tenders yet'}
            description={filters.q ? 'Try a different search or clear the filters.' : 'Upload a scraper export on the Data Ingestion page and start an extraction run.'}
            action={canOperate && !filters.q ? <Button onClick={() => navigate('/ingestion')}>Go to Data Ingestion</Button> : undefined} />}
          footer={<Pagination meta={list.data?.meta} onPage={(page) => update({ page }, { resetPage: false })} onPageSize={(pageSize) => update({ pageSize })} />}
        />
      </Card>

      <BulkActionBar selected={selected} clear={() => setSelected(new Set())} onDone={list.reload} isAdmin={isAdmin} />
      <TenderQuickView id={quick} onClose={() => setQuick(null)} onChanged={list.reload} />
    </div>
  );
}
