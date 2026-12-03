import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GitCompare, Link2 } from 'lucide-react';
import { useAuth } from '../../../app/providers/AuthProvider.jsx';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { useApi } from '../../../shared/hooks/index.js';
import { formatDateTime, formatMoney, formatPortalDate, humanize, tenderCode } from '../../../shared/lib/format.js';
import { Button, Card, CardBody, CardHeader, Drawer, Field, Input, KeyValueGrid, Modal, Skeleton, StatusBadge } from '../../../shared/ui/index.js';

const COMPARE_FIELDS = ['local_title', 'notice_title', 'notice_no', 'publish_date', 'notice_deadline', 'est_amount', 'currency', 'earnest_money_deposit',
  'contract_duration', 'local_description', 'notice_summary_english', 'eligibility', 'cpvs', 'customer_details'];

function ResultCompare({ tender, resultId, onClose, onAccepted }) {
  const toast = useToast();
  const result = useApi(() => api.tenders.result(tender.id, resultId), [resultId], { enabled: Boolean(resultId) });
  const [busy, setBusy] = useState(false);
  const show = (v) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const diffs = result.data?.record ? COMPARE_FIELDS.filter((f) => JSON.stringify(tender.record[f]) !== JSON.stringify(result.data.record[f])) : [];
  const accept = async () => {
    setBusy(true);
    try {
      await api.tenders.acceptResult(tender.id, resultId, tender.etag);
      toast.success('New extraction accepted');
      onAccepted();
      onClose();
    } catch (err) {
      toast.error('Could not accept', err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open={Boolean(resultId)} onClose={onClose} title={`Compare with extraction #${resultId}`} width="max-w-3xl"
      subtitle={result.data && `Run #${result.data.runId} · ${formatDateTime(result.data.createdAt)} · ${result.data.outcome}`}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} onClick={accept} disabled={!diffs.length}>Accept this extraction</Button></>}>
      {!result.data ? <Skeleton className="h-60" /> : !diffs.length ? <p className="text-sm text-fg-3">No differences in the key fields.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-fg-3"><th className="py-2 pr-3">Field</th><th className="py-2 pr-3">Current (yours)</th><th className="py-2">New extraction</th></tr></thead>
          <tbody>
            {diffs.map((f) => (
              <tr key={f} className="border-t border-border align-top">
                <td className="py-2 pr-3 font-mono text-xs text-fg-3">{f}</td>
                <td className="py-2 pr-3"><span className="rounded bg-bad-soft px-1 break-words text-fg-2">{show(tender.record[f]).slice(0, 600)}</span></td>
                <td className="py-2"><span className="rounded bg-ok-soft px-1 break-words text-fg-2">{show(result.data.record[f]).slice(0, 600)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Drawer>
  );
}

function LinkParentDialog({ tender, open, onClose, onDone }) {
  const toast = useToast();
  const [value, setValue] = useState(tender.parent ? tenderCode(tender.parent.id) : '');
  const save = async () => {
    const parentId = value.trim() ? Number(value.replace(/^tnd-0*/i, '')) : null;
    try {
      await api.tenders.linkParent(tender.id, parentId);
      toast.success(parentId ? 'Linked to parent tender' : 'Link removed');
      onDone();
      onClose();
    } catch (err) {
      toast.error('Could not link', err);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Link to parent tender" size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <Field label="Parent tender ID" hint="The original notice this amendment changes, e.g. TND-000123. Leave empty to unlink.">
        {(id) => <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} placeholder="TND-000123" />}
      </Field>
    </Modal>
  );
}

export function OverviewTab({ tender: t, onChanged }) {
  const { canOperate } = useAuth();
  const [compare, setCompare] = useState(null);
  const [linking, setLinking] = useState(false);
  const r = t.record;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-5 xl:col-span-2">
        <Card>
          <CardHeader title="Notice" />
          <CardBody>
            <KeyValueGrid columns={3} items={[
              { label: 'English title', value: t.title, wide: true },
              t.localTitle !== t.title && { label: `Original title (${t.language ?? '?'})`, value: t.localTitle, wide: true },
              { label: 'Notice number', value: r.notice_no, mono: true },
              { label: 'Notice type', value: r.document_type_description ?? r.notice_type },
              { label: 'Contract type', value: r.notice_contract_type ?? r.contract_type_actual },
              { label: 'Procedure', value: r.type_of_procedure_actual ?? r.type_of_procedure },
              { label: 'Published', value: formatPortalDate(t.publishedAt) },
              { label: 'Closing', value: `${formatPortalDate(t.closingAt)}${t.isDeadlineAssumed ? ' · assumed (publish + 15 days)' : ''}` },
              { label: 'Estimated value', value: formatMoney(t.estimatedValue, t.currency) },
              { label: 'EMD', value: r.earnest_money_deposit },
              { label: 'Document cost', value: r.document_cost ? formatMoney(r.document_cost, t.currency) : null },
              { label: 'Contract duration', value: r.contract_duration },
              { label: 'CPV codes', value: t.cpvs.join(', ') },
              { label: 'Country / state', value: [t.country, ...(r.performance_state ?? []).map((s) => s.performance_state)].filter(Boolean).join(' · ') },
              { label: 'Identifier', value: t.identifier, mono: true, wide: true },
            ]} />
          </CardBody>
        </Card>
        {(r.notice_summary_english || r.local_description) && (
          <Card>
            <CardHeader title="Description" subtitle={r.notice_summary_english ? 'English summary' : `Original language (${t.language})`} />
            <CardBody><p className="text-sm leading-relaxed whitespace-pre-line text-fg-2">{r.notice_summary_english ?? r.local_description}</p></CardBody>
          </Card>
        )}
        {r.eligibility && (
          <Card>
            <CardHeader title="Eligibility" />
            <CardBody><p className="text-sm leading-relaxed whitespace-pre-line text-fg-2">{r.eligibility}</p></CardBody>
          </Card>
        )}
      </div>

      <div className="space-y-5">
        <Card>
          <CardHeader title="Buyer" />
          <CardBody>
            <KeyValueGrid columns={1} items={[
              { label: 'Organization', value: r.customer_details?.[0]?.org_name },
              { label: 'Address', value: [r.customer_details?.[0]?.org_address, r.customer_details?.[0]?.org_city, r.customer_details?.[0]?.org_country].filter(Boolean).join(', ') },
              { label: 'Contact', value: [r.customer_details?.[0]?.contact_person, r.customer_details?.[0]?.org_email, r.customer_details?.[0]?.org_phone].filter(Boolean).join(' · ') },
            ]} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Amendments" actions={canOperate && <Button size="xs" variant="ghost" icon={Link2} onClick={() => setLinking(true)}>Link parent</Button>} />
          <CardBody className="space-y-2 text-sm">
            {t.parent && <p className="text-fg-2">Amends <Link className="font-medium text-accent-text hover:underline" to={`/tenders/${t.parent.id}`}>{t.parent.code}</Link> · {t.parent.title}</p>}
            {t.amendments.map((a) => (
              <p key={a.id} className="text-fg-2">Corrigendum <Link className="font-medium text-accent-text hover:underline" to={`/tenders/${a.id}`}>{a.code}</Link> · {formatPortalDate(a.publishedAt, { time: false })}</p>
            ))}
            {!t.parent && !t.amendments.length && <p className="text-fg-3">No linked amendments.</p>}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Extraction results" subtitle="Each run that produced this tender" />
          <ul className="divide-y divide-border">
            {t.results.length ? t.results.map((x, i) => (
              <li key={x.id} className="flex items-center gap-3 px-4 py-2.5 text-sm sm:px-5">
                <div className="min-w-0 flex-1">
                  <Link to={`/pipeline/runs/${x.runId}`} className="font-medium text-fg hover:underline">Run #{x.runId}</Link>
                  <p className="text-xs text-fg-3">{formatDateTime(x.createdAt)} · attachments {humanize(x.attachmentStatus ?? 'n/a')}</p>
                </div>
                <StatusBadge kind="outcome" value={x.outcome} />
                {i === 0 && t.edited && canOperate && <Button size="xs" variant="ghost" icon={GitCompare} onClick={() => setCompare(x.id)}>Compare</Button>}
              </li>
            )) : <li className="px-5 py-3 text-sm text-fg-3">{t.isManual ? 'Created manually.' : 'No results kept.'}</li>}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Decision" />
          <CardBody className="text-sm text-fg-2">
            {t.decision ? <p><StatusBadge value={t.status} /> by <strong className="text-fg">{t.decision.by}</strong> · {formatDateTime(t.decision.at)}{t.decision.note && <span className="mt-1 block text-fg-3">“{t.decision.note}”</span>}</p>
              : <p className="text-fg-3">{t.status === 'valid' ? 'Valid automatically - no human decision needed.' : 'No decision yet.'}</p>}
            {t.assignee && <p className="mt-2">Assigned to <strong className="text-fg">{t.assignee.name}</strong>{t.assignee.dueAt && ` · due ${formatDateTime(t.assignee.dueAt)}`}</p>}
          </CardBody>
        </Card>
      </div>

      <ResultCompare tender={t} resultId={compare} onClose={() => setCompare(null)} onAccepted={onChanged} />
      {linking && <LinkParentDialog tender={t} open onClose={() => setLinking(false)} onDone={onChanged} />}
    </div>
  );
}
