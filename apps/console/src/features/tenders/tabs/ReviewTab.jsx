import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, BadgeCheck, CheckCircle2, Info, Languages, RefreshCw, Save, ShieldAlert, Wand2, XCircle } from 'lucide-react';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { problemOf } from '../../../shared/api/http.js';
import { useApi } from '../../../shared/hooks/index.js';
import { cn, humanize } from '../../../shared/lib/format.js';
import { REASON_HELP } from '../../../shared/lib/status.js';
import {
  Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, Field, InlineAlert, Input, Select, Textarea,
} from '../../../shared/ui/index.js';
import { formValues, toFields } from './review-form.js';

const schema = z.object({
  local_title: z.string().trim().min(7, 'At least 7 characters (schema rule)').max(4000),
  notice_title: z.string().trim().min(7, 'At least 7 characters (schema rule)'),
  local_description: z.string().max(100_000).optional(),
  notice_summary_english: z.string().max(100_000).optional(),
  notice_no: z.string().max(500).optional(),
  org_name: z.string().trim().min(1, 'The buyer organisation is required').max(1000),
  publish_date: z.string().min(1, 'A publish date is required'),
  notice_deadline: z.string().optional(),
  est_amount: z.union([z.literal(''), z.coerce.number().min(0, 'Cannot be negative')]),
  currency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/, '3-letter ISO code, e.g. INR'),
  earnest_money_deposit: z.string().max(500).optional(),
  contract_duration: z.string().max(500).optional(),
  eligibility: z.string().max(100_000).optional(),
  cpvs: z.string().trim().min(8, 'At least one CPV code is required').refine((v) => v.split(/[\s,;]+/).filter(Boolean).every((c) => /^\d{8}$/.test(c)), 'Each CPV code has 8 digits'),
  notice_contract_type: z.string().optional(),
  comment: z.string().max(2000).optional(),
});

function Highlighted({ text, terms }) {
  if (!text || !terms.length) return text ?? null;
  const pattern = new RegExp(`(${terms.map((t) => t.sourceTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(pattern).map((part, i) => {
    const term = terms.find((t) => t.sourceTerm.toLowerCase() === part.toLowerCase());
    if (!term) return part;
    return (
      <mark key={i} title={term.doNotTranslate ? 'Do not translate' : `→ ${term.englishTerm}${term.note ? ` (${term.note})` : ''}`}
        className={cn('rounded px-0.5', term.doNotTranslate ? 'bg-info-soft text-info' : 'bg-warn-soft text-fg')}>{part}</mark>
    );
  });
}

export function ReviewTab({ tender: t, onChanged }) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [resolving, setResolving] = useState(null);
  const [note, setNote] = useState('');
  const initial = useMemo(() => formValues(t.record), [t.record]);
  const { register, handleSubmit, formState: { errors, isDirty }, reset } = useForm({ resolver: zodResolver(schema), defaultValues: initial });
  const needsTranslation = t.language && t.language !== 'EN';
  const glossary = useApi(() => api.glossary.list({ language: t.language }), [t.language], { enabled: Boolean(needsTranslation) });
  const openIssues = t.issues.filter((i) => !i.resolved);
  const review = openIssues.filter((i) => i.severity === 'review');
  const notes = openIssues.filter((i) => i.severity === 'info');
  const issueFields = new Set(review.map((i) => i.field));
  const flagged = (name) => issueFields.has(name) || (name === 'org_name' && issueFields.has('customer_details'));

  const submit = async (values) => {
    const fields = toFields(values, initial, t.record);
    if (!Object.keys(fields).length) { toast.info('Nothing changed'); return; }
    setSaving(true);
    try {
      const result = await api.tenders.update(t.id, { fields, comment: values.comment || undefined }, t.etag);
      setLastResult(result);
      toast[result.schemaErrors?.length ? 'warning' : 'success'](
        result.schemaErrors?.length ? `Saved with ${result.schemaErrors.length} schema error(s)` : `Saved - status: ${result.status}`,
        `${result.changed.length} field(s) changed${result.autoResolved ? ` · ${result.autoResolved} issue(s) resolved` : ''}`);
      reset({ ...values, comment: '' });
      onChanged();
    } catch (err) {
      const p = problemOf(err);
      if (p.status === 412) toast.error('Someone else changed this tender', 'Reload to see their changes, then apply yours again.', { action: { label: 'Reload', onClick: onChanged } });
      else toast.error('Save failed', err);
    } finally {
      setSaving(false);
    }
  };

  const revalidate = async () => {
    try {
      const result = await api.review.revalidate(t.id);
      setLastResult(result);
      toast[result.schemaErrors.length ? 'warning' : 'success']('Revalidated', result.schemaErrors.length ? `${result.schemaErrors.length} schema error(s)` : 'The record passes schema.json');
      onChanged();
    } catch (err) { toast.error('Revalidation failed', err); }
  };
  const approve = async (noteText) => {
    try { await api.review.approve(t.id, noteText || undefined, t.etag); toast.success('Approved', 'Moved to Validated Tenders'); onChanged(); }
    catch (err) { toast.error('Cannot approve', err); throw err; }
  };
  const reject = async (reason) => {
    try { await api.review.reject(t.id, reason, t.etag); toast.success('Rejected'); onChanged(); }
    catch (err) { toast.error('Cannot reject', err); throw err; }
  };
  const resolve = async () => {
    try { await api.review.resolveIssue(t.id, resolving.id, note); toast.success('Issue resolved'); setResolving(null); setNote(''); onChanged(); }
    catch (err) { toast.error('Could not resolve', err); }
  };

  const input = (name, props = {}) => ({ ...register(name), 'aria-invalid': Boolean(errors[name]) || undefined,
    className: cn(flagged(name) && 'border-warn ring-2 ring-warn/20'), ...props });

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <form onSubmit={handleSubmit(submit)} className="space-y-5" noValidate>
        {needsTranslation && (
          <Card>
            <CardHeader icon={Languages} title="Translation workspace" subtitle={`Original language: ${t.language}. AI translation is off - write the English title and summary.`} />
            <CardBody className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-3">
                <p className="text-xs font-semibold tracking-wide text-fg-3 uppercase">Original ({t.language})</p>
                <p className="rounded-lg bg-surface-2 p-3 text-sm font-medium text-fg" lang={t.language.toLowerCase()}><Highlighted text={t.record.local_title} terms={glossary.data?.data ?? []} /></p>
                {t.record.local_description && (
                  <p className="max-h-72 overflow-y-auto rounded-lg bg-surface-2 p-3 text-sm leading-relaxed whitespace-pre-line text-fg-2" lang={t.language.toLowerCase()}>
                    <Highlighted text={t.record.local_description} terms={glossary.data?.data ?? []} />
                  </p>
                )}
                {(glossary.data?.data ?? []).length > 0 && (
                  <p className="text-xs text-fg-3"><mark className="rounded bg-warn-soft px-1">term</mark> glossary translation (hover) · <mark className="rounded bg-info-soft px-1 text-info">term</mark> keep as is</p>
                )}
              </div>
              <div className="space-y-3">
                <p className="text-xs font-semibold tracking-wide text-fg-3 uppercase">English</p>
                <Field label="English title" error={errors.notice_title?.message}>{(id) => <Input id={id} {...input('notice_title')} />}</Field>
                <Field label="English summary" error={errors.notice_summary_english?.message}>{(id) => <Textarea id={id} rows={9} {...input('notice_summary_english')} />}</Field>
              </div>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Correct the extracted fields" subtitle="Changes are validated by the engine's own schema validator and recorded in the history." />
          <CardBody className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Original title" error={errors.local_title?.message} className="md:col-span-2">{(id) => <Input id={id} {...input('local_title')} />}</Field>
              {!needsTranslation && <Field label="English title" error={errors.notice_title?.message} className="md:col-span-2">{(id) => <Input id={id} {...input('notice_title')} />}</Field>}
              <Field label="Buyer organisation" error={errors.org_name?.message} className="md:col-span-2">{(id) => <Input id={id} {...input('org_name')} />}</Field>
              <Field label="Notice number" error={errors.notice_no?.message}>{(id) => <Input id={id} {...input('notice_no')} />}</Field>
              <Field label="Contract type">{(id) => (
                <Select id={id} {...input('notice_contract_type')}>
                  <option value="">—</option>{['Works', 'Supply', 'Service', 'Consultancy', 'Non consultancy'].map((v) => <option key={v} value={v}>{v}</option>)}
                </Select>
              )}</Field>
              <Field label="Published (portal time)" error={errors.publish_date?.message}>{(id) => <Input id={id} type="datetime-local" {...input('publish_date')} />}</Field>
              <Field label="Closing (portal time)" hint={t.isDeadlineAssumed ? 'Currently assumed: publish date + 15 days' : undefined} error={errors.notice_deadline?.message}>
                {(id) => <Input id={id} type="datetime-local" {...input('notice_deadline')} />}
              </Field>
              <Field label="Estimated value" error={errors.est_amount?.message} hint="Also sets the net budget (netbudgetlc), like the extractors do.">
                {(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" {...input('est_amount')} />}
              </Field>
              <Field label="Currency" error={errors.currency?.message}>{(id) => <Input id={id} maxLength={3} placeholder="INR" {...input('currency')} />}</Field>
              <Field label="EMD (earnest money)" error={errors.earnest_money_deposit?.message}>{(id) => <Input id={id} {...input('earnest_money_deposit')} />}</Field>
              <Field label="Contract duration" hint='As the samples write it, e.g. "Days 45" or "Months 24"'>{(id) => <Input id={id} {...input('contract_duration')} />}</Field>
              <Field label="CPV codes" error={errors.cpvs?.message} hint="8-digit codes, comma separated" className="md:col-span-2">{(id) => <Input id={id} inputMode="numeric" {...input('cpvs')} />}</Field>
              <Field label="Original description" className="md:col-span-2">{(id) => <Textarea id={id} rows={5} {...input('local_description')} />}</Field>
              {!needsTranslation && <Field label="English summary" className="md:col-span-2">{(id) => <Textarea id={id} rows={4} {...input('notice_summary_english')} />}</Field>}
              <Field label="Eligibility" className="md:col-span-2">{(id) => <Textarea id={id} rows={4} {...input('eligibility')} />}</Field>
              <Field label="Comment for the history (optional)" className="md:col-span-2">{(id) => <Input id={id} placeholder="e.g. Value taken from the BOQ, page 3" {...register('comment')} />}</Field>
            </div>
          </CardBody>
          <div className="sticky bottom-16 z-[5] flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:bottom-0 sm:px-5">
            {isDirty && <span className="mr-auto text-xs text-warn">Unsaved changes</span>}
            <Button type="button" variant="ghost" onClick={() => reset(initial)} disabled={!isDirty}>Discard</Button>
            <Button type="submit" icon={Save} loading={saving} disabled={!isDirty}>Save &amp; revalidate</Button>
          </div>
        </Card>
      </form>

      <aside className="space-y-5 xl:sticky xl:top-20 xl:self-start">
        <Card>
          <CardHeader title="Decision" subtitle={t.schemaErrors ? `${t.schemaErrors} schema error(s) must be fixed before approval` : 'The record passes the client schema'} />
          <CardBody className="space-y-2">
            <Button className="w-full" icon={BadgeCheck} disabled={t.schemaErrors > 0 || t.status === 'approved'} onClick={() => setDialog('approve')}>Approve</Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" icon={RefreshCw} onClick={revalidate}>Revalidate</Button>
              <Button variant="secondary" icon={XCircle} className="text-bad" disabled={t.status === 'rejected'} onClick={() => setDialog('reject')}>Reject</Button>
            </div>
          </CardBody>
        </Card>

        {lastResult?.identifierSuggestion && (
          <InlineAlert tone="info" icon={Wand2} title="Identifier would change"
            action={<Button size="xs" variant="secondary" onClick={async () => {
              try { await api.tenders.update(t.id, { fields: { identifier: lastResult.identifierSuggestion }, comment: 'Identifier rebuilt from the edited fields' }, (await api.tenders.get(t.id)).etag); toast.success('Identifier updated'); setLastResult(null); onChanged(); }
              catch (err) { toast.error('Could not update', err); }
            }}>Apply</Button>}>
            The identifier recipe produces a different value after your edits.
          </InlineAlert>
        )}

        {lastResult?.schemaErrors?.length > 0 && (
          <InlineAlert tone="bad" icon={ShieldAlert} title="Schema errors">
            <ul className="mt-1 space-y-1 text-xs">{lastResult.schemaErrors.map((e) => <li key={e.path + e.detail}><span className="font-mono">{e.path}</span>: {e.detail}</li>)}</ul>
          </InlineAlert>
        )}

        <Card>
          <CardHeader title="Open issues" subtitle={review.length ? 'Fields with issues are highlighted in the form' : undefined} />
          <ul className="divide-y divide-border">
            {review.length === 0 && <li className="flex items-center gap-2 px-5 py-4 text-sm text-ok"><CheckCircle2 className="size-4" />No open review issues</li>}
            {review.map((issue) => (
              <li key={issue.id} className="px-4 py-3 sm:px-5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-fg">{humanize(issue.reason)}</p>
                    <p className="font-mono text-[0.7rem] text-fg-3">{issue.path ?? issue.field}</p>
                    <p className="mt-1 text-xs break-words text-fg-2">{issue.detail ?? REASON_HELP[issue.reason]}</p>
                    {issue.detail && REASON_HELP[issue.reason] && <p className="mt-1 text-xs text-fg-3">{REASON_HELP[issue.reason]}</p>}
                  </div>
                </div>
                {issue.origin !== 'schema' && (
                  resolving?.id === issue.id ? (
                    <div className="mt-2 space-y-2 pl-6">
                      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is this OK? (kept in the history)" autoFocus />
                      <div className="flex gap-2"><Button size="xs" onClick={resolve} disabled={note.trim().length < 3}>Resolve</Button><Button size="xs" variant="ghost" onClick={() => setResolving(null)}>Cancel</Button></div>
                    </div>
                  ) : <button type="button" className="mt-1.5 pl-6 text-xs font-medium text-accent-text hover:underline" onClick={() => { setResolving(issue); setNote(''); }}>Mark as resolved…</button>
                )}
              </li>
            ))}
          </ul>
        </Card>

        {notes.length > 0 && (
          <Card>
            <CardHeader title="Engine notes" subtitle="Informational - no action required" />
            <ul className="divide-y divide-border">
              {notes.map((n) => (
                <li key={n.id} className="flex gap-2 px-4 py-2.5 text-xs sm:px-5">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden />
                  <span className="text-fg-2"><span className="font-medium text-fg">{humanize(n.reason)}</span>{n.detail && ` - ${n.detail}`}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <p className="px-1 text-xs text-fg-3">Saving uses optimistic concurrency: if a colleague saved in the meantime you will be asked to reload instead of overwriting their work. <Badge>ETag</Badge></p>
      </aside>

      <ConfirmDialog open={dialog === 'approve'} onClose={() => setDialog(null)} title="Approve this tender?" confirmLabel="Approve"
        description="Open review issues are accepted with your approval. The tender moves to Validated Tenders." requireReason={false} onConfirm={() => approve('')} />
      <ConfirmDialog open={dialog === 'reject'} onClose={() => setDialog(null)} title="Reject this tender?" confirmLabel="Reject" tone="danger"
        requireReason reasonLabel="Reason (required, kept in the history)" onConfirm={reject} />
    </div>
  );
}
