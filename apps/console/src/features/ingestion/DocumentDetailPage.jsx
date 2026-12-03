import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, FileSearch, Play, Quote, Sparkles, Table2 } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { formatBytes, formatDateTime, formatMoney, formatNumber, humanize, tenderCode } from '../../shared/lib/format.js';
import {
  Badge, Button, Card, CardBody, CardHeader, DataTable, EmptyState, ErrorState, Field, InlineAlert, Input, KeyValueGrid, Modal, PageHeader, PageLoader,
  Pagination, ReconciliationBar, Select, StatusBadge, Textarea,
} from '../../shared/ui/index.js';

const FIELD_LABEL = { est_amount: 'Estimated value', earnest_money_deposit: 'EMD', notice_deadline: 'Closing date', notice_no: 'Reference' };

function ApplyCandidate({ document, candidate, onClose }) {
  const toast = useToast();
  const [tenderId, setTenderId] = useState('');
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try {
      const id = Number(tenderId.replace(/^tnd-0*/i, ''));
      const result = await api.documents.applyCandidate(document.id, { tenderId: id, field: candidate.field, value: candidate.value, page: candidate.page ?? null, evidence: candidate.evidence });
      toast.success(`Applied to ${tenderCode(id)}`, `Status: ${result.status ?? 'unchanged'} · recorded in the history with evidence`);
      onClose();
    } catch (err) { toast.error('Could not apply', err); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Apply ${FIELD_LABEL[candidate.field]}`} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={apply} disabled={!tenderId.trim()}>Apply as correction</Button></>}>
      <p className="mb-3 text-sm text-fg-2">Value <strong className="text-fg">{String(candidate.value)}</strong>{candidate.page ? ` from page ${candidate.page}` : ''}.</p>
      <Field label="Tender ID" hint="The tender this document belongs to, e.g. TND-000042">{(id) => <Input id={id} value={tenderId} onChange={(e) => setTenderId(e.target.value)} placeholder="TND-000042" />}</Field>
    </Modal>
  );
}

function CreateTender({ document, inspection, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  const sources = useApi(() => api.sources.list(), []);
  const pick = (field) => inspection.candidates?.find((c) => c.field === field)?.value;
  const [form, setForm] = useState({ family: 'in_ireps', kind: 'spn', title: '', org: inspection.ireps_nit?.org_name ?? '', notice_no: pick('notice_no') ?? '',
    est_amount: pick('est_amount') ?? '', deadline: pick('notice_deadline') ?? '', publish: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const create = async () => {
    setBusy(true);
    try {
      const fields = { local_title: form.title, notice_no: form.notice_no || null, publish_date: form.publish ? `${form.publish.replace(/-/g, '/')} 00:00:00` : null,
        notice_deadline: form.deadline || null, est_amount: form.est_amount ? Number(form.est_amount) : 0, netbudgetlc: form.est_amount ? Number(form.est_amount) : 0,
        customer_details: [{ org_name: form.org }] };
      const result = await api.documents.createTender(document.id, { scriptName: `${form.family}_${form.kind}`, fields });
      toast.success(`${tenderCode(result.id)} created`, result.errors?.length ? `${result.errors.length} schema issue(s) - it is in the review queue` : 'Schema-valid');
      navigate(`/tenders/${result.id}?tab=review`);
    } catch (err) { toast.error('Could not create the tender', err); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Create a tender from this document" size="lg" description="Built by the engine's composer: profile statics and business rules apply, then schema validation."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={create} disabled={form.title.trim().length < 7 || !form.org.trim()}>Create tender</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Source family">{(id) => <Select id={id} value={form.family} onChange={set('family')}>{(sources.data?.data ?? []).map((s) => <option key={s.family} value={s.family}>{s.displayName}</option>)}</Select>}</Field>
        <Field label="Notice kind">{(id) => <Select id={id} value={form.kind} onChange={set('kind')}><option value="spn">Tender notice (spn)</option><option value="ca">Contract award (ca)</option><option value="amd">Amendment (amd)</option></Select>}</Field>
        <Field label="Title" className="sm:col-span-2">{(id) => <Input id={id} value={form.title} onChange={set('title')} />}</Field>
        <Field label="Buyer organisation" className="sm:col-span-2">{(id) => <Input id={id} value={form.org} onChange={set('org')} />}</Field>
        <Field label="Reference">{(id) => <Input id={id} value={form.notice_no} onChange={set('notice_no')} />}</Field>
        <Field label="Estimated value">{(id) => <Input id={id} type="number" value={form.est_amount} onChange={set('est_amount')} />}</Field>
        <Field label="Published">{(id) => <Input id={id} type="date" value={form.publish} onChange={set('publish')} />}</Field>
        <Field label="Closing (YYYY/MM/DD HH:MM:SS)">{(id) => <Input id={id} value={form.deadline} onChange={set('deadline')} placeholder="2026/12/31 15:00:00" />}</Field>
      </div>
    </Modal>
  );
}

export function DocumentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { canOperate } = useAuth();
  const doc = useApi(() => api.documents.get(id), [id]);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const isExport = doc.data?.type === 'scraper_json';
  const records = useApi(() => api.documents.records(id, { page, status }), [id, page, status], { enabled: Boolean(isExport) });
  const [inspecting, setInspecting] = useState(false);
  const [apply, setApply] = useState(null);
  const [creating, setCreating] = useState(false);
  usePage({ title: doc.data?.name ?? 'Document', breadcrumbs: [{ label: 'Data Ingestion', to: '/ingestion' }], entity: { type: 'document', id } });

  if (doc.error) return <Card><ErrorState problem={doc.error} onRetry={doc.reload} /></Card>;
  if (!doc.data) return <PageLoader />;
  const d = doc.data;
  const inspection = d.inspection;

  const inspect = async () => {
    setInspecting(true);
    try { await api.documents.inspect(d.id); doc.reload(); toast.success('Document inspected'); }
    catch (err) { toast.error('Inspection failed', err); } finally { setInspecting(false); }
  };
  const ledgerCounts = { valid: d.ledger.valid, review: d.ledger.review, failed: d.ledger.failed, duplicate: d.ledger.duplicate, unchanged: d.ledger.unchanged, pending: d.ledger.pending };

  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <Link to="/ingestion" className="inline-flex items-center gap-1 text-sm text-fg-3 hover:text-fg"><ArrowLeft className="size-4" />Data Ingestion</Link>
      <PageHeader title={d.name} description={`${d.type.toUpperCase()} · ${formatBytes(d.size)} · uploaded ${formatDateTime(d.createdAt)} by ${d.uploadedBy?.name ?? '—'}`}
        actions={(
          <>
            <StatusBadge kind="document" value={d.status} />
            <a href={api.documents.downloadUrl(d.id)}><Button variant="secondary" icon={Download}>Download</Button></a>
            {isExport && canOperate && !['queued', 'processing'].includes(d.status) && (
              <Button icon={Play} onClick={async () => { try { const run = await api.runs.start({ documentIds: [d.id] }); navigate(`/pipeline/runs/${run.id}`); } catch (e) { toast.error('Cannot start', e); } }}>Start run</Button>
            )}
            {!isExport && canOperate && <Button icon={FileSearch} loading={inspecting} onClick={inspect}>{inspection ? 'Inspect again' : 'Inspect'}</Button>}
          </>
        )} />

      <Card><CardBody><KeyValueGrid columns={3} items={[
        { label: 'SHA-256', value: d.sha256, mono: true, wide: true },
        { label: 'Purpose', value: humanize(d.purpose) },
        isExport && { label: 'Records', value: formatNumber(d.records) },
        isExport && { label: 'Script names', value: d.scriptNames.join(', ') },
        isExport && d.expectedRecords && { label: 'Expected records', value: formatNumber(d.expectedRecords) },
        isExport && d.manifestSize > 0 && { label: 'Manifest entries', value: formatNumber(d.manifestSize) },
      ]} /></CardBody></Card>

      {isExport && (
        <>
          <Card>
            <CardHeader title="Completeness ledger" subtitle="Where every record of this file ended up" />
            <CardBody><ReconciliationBar counts={ledgerCounts} total={d.records} /></CardBody>
          </Card>
          {d.runs.length > 0 && (
            <Card>
              <CardHeader title="Runs that used this file" />
              <ul className="divide-y divide-border">
                {d.runs.map((r) => (
                  <li key={r.id}><Link to={`/pipeline/runs/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-surface-2/60">
                    <span className="text-fg">Run #{r.id} <span className="text-fg-3">· {r.type} · {formatDateTime(r.createdAt)}</span></span>
                    <span className="flex items-center gap-3 text-xs text-fg-3"><span className="tabular">{r.valid} valid · {r.review} review · {r.failed} failed</span><StatusBadge kind="run" value={r.status} /></span>
                  </Link></li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="overflow-hidden">
            <CardHeader title="Records" actions={(
              <Select className="h-8 w-40 text-xs" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter records by status">
                <option value="">All statuses</option>{['pending', 'valid', 'review', 'failed', 'duplicate', 'unchanged'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </Select>
            )} />
            <DataTable rows={records.data?.data} loading={records.loading} error={records.error} onRetry={records.reload}
              onRowClick={(r) => r.tenderId && navigate(`/tenders/${r.tenderId}`)}
              columns={[
                { key: 'index', header: '#', className: 'font-mono text-xs', render: (r) => r.index },
                { key: 'script', header: 'Script', priority: 3, render: (r) => r.scriptName },
                { key: 'url', header: 'Notice URL', className: 'max-w-[28rem]', render: (r) => <span className="line-clamp-1 font-mono text-xs break-all">{r.noticeUrl ?? '—'}</span> },
                { key: 'tender', header: 'Tender', render: (r) => (r.tenderId ? <span className="font-mono text-xs text-accent-text">{tenderCode(r.tenderId)}</span> : '—') },
                { key: 'status', header: 'Status', render: (r) => <span className="inline-flex flex-col gap-0.5"><StatusBadge kind="outcome" value={r.status} />{r.error && <span className="max-w-xs truncate text-[0.7rem] text-bad" title={r.error}>{r.error}</span>}</span> },
              ]}
              cardTitle={(r) => `#${r.index} · ${r.noticeUrl ?? r.scriptName}`} cardBadge={(r) => <StatusBadge kind="outcome" value={r.status} />}
              footer={<Pagination meta={records.data?.meta} onPage={setPage} />} />
          </Card>
        </>
      )}

      {!isExport && (
        !inspection ? (
          <Card><EmptyState icon={FileSearch} title="Not inspected yet" description="Inspect the document to read its text, BOQ table and candidate values with evidence."
            action={canOperate && <Button icon={FileSearch} loading={inspecting} onClick={inspect}>Inspect now</Button>} /></Card>
        ) : (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_26rem]">
            <div className="space-y-5">
              {inspection.scanned && <InlineAlert tone="warn" title="Scanned PDF">The PDF has no text layer.{inspection.ocr ? ' OCR text is shown below for manual review.' : ' Enable OCR (OCR_ENABLED) or review it manually.'}</InlineAlert>}
              {inspection.boq && (
                <Card className="overflow-hidden">
                  <CardHeader icon={Table2} title={`BOQ ${inspection.boq.filename ?? ''}`} subtitle={inspection.boq.status === 'ok' ? `${inspection.boq.items.length} item(s) · total ${formatNumber(inspection.boq.total)}` : humanize(inspection.boq.status)} />
                  {inspection.boq.items?.length > 0 && (
                    <div className="max-h-96 overflow-auto">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-surface-2 text-xs text-fg-3"><tr><th className="px-4 py-2 text-left">#</th><th className="px-4 py-2 text-left">Description</th><th className="px-4 py-2 text-right">Qty</th><th className="px-4 py-2 text-right">Rate</th><th className="px-4 py-2 text-right">Amount</th></tr></thead>
                        <tbody>{inspection.boq.items.map((it, i) => (
                          <tr key={i} className="border-t border-border"><td className="px-4 py-1.5 text-fg-3">{it.sno ?? i + 1}</td><td className="px-4 py-1.5 text-fg-2">{it.description}</td>
                            <td className="px-4 py-1.5 text-right tabular">{it.quantity} {it.unit}</td><td className="px-4 py-1.5 text-right tabular">{formatNumber(it.rate)}</td><td className="px-4 py-1.5 text-right tabular">{formatNumber(it.amount)}</td></tr>
                        ))}</tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )}
              {inspection.text && (
                <Card>
                  <CardHeader title="Extracted text" subtitle={inspection.pages ? `${inspection.pages} page(s)` : undefined} />
                  <CardBody><Textarea readOnly rows={18} value={inspection.text} className="font-mono text-xs" aria-label="Extracted text" /></CardBody>
                </Card>
              )}
            </div>
            <div className="space-y-5">
              <Card>
                <CardHeader icon={Sparkles} title="Candidate values" subtitle="Found by labelled patterns; each shows its evidence. Nothing is applied without you." />
                <ul className="divide-y divide-border">
                  {(inspection.candidates ?? []).length === 0 && <li className="px-5 py-6 text-center text-xs text-fg-3">No candidate values found.</li>}
                  {(inspection.candidates ?? []).map((c, i) => (
                    <li key={i} className="px-4 py-3 sm:px-5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-fg">{FIELD_LABEL[c.field] ?? c.field}: <span className="font-semibold">{c.field === 'est_amount' ? formatMoney(c.value, c.currency ?? 'INR') : String(c.value)}</span></p>
                        {c.page && <Badge>p. {c.page}</Badge>}
                      </div>
                      <p className="mt-1 flex gap-1.5 text-xs text-fg-3"><Quote className="mt-0.5 size-3 shrink-0" />{c.evidence}</p>
                      {canOperate && <button type="button" onClick={() => setApply(c)} className="mt-1.5 text-xs font-medium text-accent-text hover:underline">Apply to a tender…</button>}
                    </li>
                  ))}
                </ul>
              </Card>
              {canOperate && <Button className="w-full" variant="secondary" onClick={() => setCreating(true)}>Create a tender from this document</Button>}
              {inspection.ireps_nit && (
                <Card><CardHeader title="IREPS NIT detected" subtitle={`Format: ${inspection.ireps_nit.format}`} /><CardBody className="text-sm text-fg-2">
                  <p><strong className="text-fg">{inspection.ireps_nit.org_name}</strong></p>
                  <p className="mt-1">{inspection.ireps_nit.items?.length ?? 0} item(s), {inspection.ireps_nit.eligibility?.length ?? 0} eligibility condition(s).</p>
                </CardBody></Card>
              )}
            </div>
          </div>
        )
      )}
      {apply && <ApplyCandidate document={d} candidate={apply} onClose={() => setApply(null)} />}
      {creating && <CreateTender document={d} inspection={inspection} onClose={() => setCreating(false)} />}
    </div>
  );
}
