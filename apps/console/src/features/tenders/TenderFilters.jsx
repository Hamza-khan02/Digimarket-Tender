import { useEffect, useState } from 'react';
import { Filter, Search, X } from 'lucide-react';
import { useDebounce, useMediaQuery } from '../../shared/hooks/index.js';
import { Button, Drawer, Field, FilterChip, Input, Select } from '../../shared/ui/index.js';

const STATUS_OPTIONS = [['', 'Any status'], ['valid', 'Valid'], ['approved', 'Approved'], ['review', 'In review'], ['rejected', 'Rejected'], ['validated', 'Validated (valid + approved)']];

function AdvancedFields({ filters, update, sources, showStatus }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {showStatus && (
        <Field label="Status">{(id) => (
          <Select id={id} value={filters.status ?? ''} onChange={(e) => update({ status: e.target.value })}>
            {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        )}</Field>
      )}
      <Field label="Source portal">{(id) => (
        <Select id={id} value={filters.sourceId ?? ''} onChange={(e) => update({ sourceId: e.target.value })}>
          <option value="">All sources</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
        </Select>
      )}</Field>
      <Field label="Date field">{(id) => (
        <Select id={id} value={filters.dateField ?? 'published'} onChange={(e) => update({ dateField: e.target.value })}>
          <option value="published">Published</option><option value="closing">Closing</option><option value="created">Added to PRISM</option>
        </Select>
      )}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="From">{(id) => <Input id={id} type="date" value={filters.from ?? ''} onChange={(e) => update({ from: e.target.value })} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="date" value={filters.to ?? ''} onChange={(e) => update({ to: e.target.value })} />}</Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Min value">{(id) => <Input id={id} type="number" min="0" inputMode="decimal" value={filters.minValue ?? ''} onChange={(e) => update({ minValue: e.target.value })} />}</Field>
        <Field label="Max value">{(id) => <Input id={id} type="number" min="0" inputMode="decimal" value={filters.maxValue ?? ''} onChange={(e) => update({ maxValue: e.target.value })} />}</Field>
      </div>
      <Field label="CPV code (prefix)" hint="e.g. 45 for construction work">{(id) => <Input id={id} inputMode="numeric" maxLength={8} value={filters.cpv ?? ''} onChange={(e) => update({ cpv: e.target.value.replace(/\D/g, '') })} />}</Field>
      <Field label="Country (ISO)">{(id) => <Input id={id} maxLength={2} placeholder="IN, GB, FR…" value={filters.country ?? ''} onChange={(e) => update({ country: e.target.value.toUpperCase() })} />}</Field>
      <Field label="Assignee">{(id) => (
        <Select id={id} value={filters.assignee ?? ''} onChange={(e) => update({ assignee: e.target.value })}>
          <option value="">Anyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option>
        </Select>
      )}</Field>
      <Field label="Other">{(id) => (
        <Select id={id} value={filters.attachmentIssues === 'true' ? 'att' : filters.watched === 'true' ? 'watched' : filters.manual === 'true' ? 'manual' : ''}
          onChange={(e) => update({ attachmentIssues: e.target.value === 'att' ? 'true' : '', watched: e.target.value === 'watched' ? 'true' : '', manual: e.target.value === 'manual' ? 'true' : '' })}>
          <option value="">—</option><option value="watched">On my watchlist</option><option value="att">Attachment problems</option><option value="manual">Created manually</option>
        </Select>
      )}</Field>
    </div>
  );
}

const LABELS = {
  status: (v) => `Status: ${v}`, sourceId: (v, s) => s.find((x) => String(x.id) === String(v))?.displayName ?? `Source ${v}`, from: (v) => `From ${v}`, to: (v) => `To ${v}`,
  minValue: (v) => `≥ ${v}`, maxValue: (v) => `≤ ${v}`, cpv: (v) => `CPV ${v}…`, country: (v) => `Country ${v}`, assignee: (v) => `Assignee: ${v}`,
  watched: () => 'Watchlist', attachmentIssues: () => 'Attachment problems', manual: () => 'Manual', reason: (v) => `Reason: ${v}`, language: (v) => `Language ${v}`,
};

export function TenderFilters({ filters, update, reset, sources, showStatus = true, extra }) {
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(filters.q ?? '');
  const debounced = useDebounce(q, 350);
  useEffect(() => { if ((filters.q ?? '') !== debounced) update({ q: debounced }); }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQ(filters.q ?? ''); }, [filters.q]);

  const active = Object.keys(LABELS).filter((k) => filters[k] && !(k === 'status' && !showStatus));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <Input icon={Search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, reference, organisation, TND-…" aria-label="Search tenders" />
        </div>
        {isDesktop && showStatus && (
          <Select className="w-44" aria-label="Status" value={filters.status ?? ''} onChange={(e) => update({ status: e.target.value })}>
            {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        )}
        {isDesktop && (
          <Select className="w-56" aria-label="Source" value={filters.sourceId ?? ''} onChange={(e) => update({ sourceId: e.target.value })}>
            <option value="">All sources</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
          </Select>
        )}
        <Button variant="secondary" icon={Filter} onClick={() => setOpen(true)}>
          Filters{active.length ? <span className="ml-1 rounded-full bg-accent-soft px-1.5 text-xs text-accent-text">{active.length}</span> : null}
        </Button>
        {extra}
      </div>
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {active.map((k) => <FilterChip key={k} label={LABELS[k](filters[k], sources)} onRemove={() => update({ [k]: '' })} />)}
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-xs font-medium text-fg-3 hover:text-fg"><X className="size-3.5" />Clear all</button>
        </div>
      )}
      <Drawer open={open} onClose={() => setOpen(false)} title="Filter tenders" width="max-w-lg"
        footer={<><Button variant="ghost" onClick={() => { reset(); setOpen(false); }}>Reset</Button><Button onClick={() => setOpen(false)}>Show results</Button></>}>
        <AdvancedFields filters={filters} update={update} sources={sources} showStatus={showStatus} />
      </Drawer>
    </div>
  );
}
