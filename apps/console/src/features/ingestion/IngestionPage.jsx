import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, FileSearch, Info, ListChecks, Play, Trash2, UploadCloud, Workflow } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useQueryState } from '../../shared/hooks/index.js';
import { formatBytes, formatDateTime, formatNumber } from '../../shared/lib/format.js';
import {
  Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, DataTable, Field, InlineAlert, Input, Menu, PageHeader, Pagination, SegmentedControl,
  StatusBadge, Textarea,
} from '../../shared/ui/index.js';
import { Dropzone } from './Dropzone.jsx';

const LIMITS = { json: 100, other: 60 };

export function IngestionPage() {
  usePage({ title: 'Data Ingestion' });
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [purpose, setPurpose] = useState('extraction');
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState({});
  const [uploading, setUploading] = useState(false);
  const [expected, setExpected] = useState('');
  const [manifest, setManifest] = useState('');
  const [startAfter, setStartAfter] = useState(true);
  const [useAttachments, setUseAttachments] = useState(true);
  const [force, setForce] = useState(false);
  const [lastErrors, setLastErrors] = useState([]);
  const [filters, update] = useQueryState({ page: '1', pageSize: '25', sort: 'created', order: 'desc' });
  const [selected, setSelected] = useState(new Set());
  const [deleting, setDeleting] = useState(null);
  const history = useApi((signal) => api.documents.list(filters, signal), [JSON.stringify(filters)]);
  const accept = purpose === 'extraction' ? ['json'] : ['pdf', 'zip', 'xls', 'xlsx'];

  const startRun = async (documentIds) => {
    const run = await api.runs.start({ documentIds, options: { useAttachments, force }, expectedRecords: expected ? Number(expected) : undefined });
    toast.success(`Run #${run.id} queued`, `${formatNumber(run.totalRecords)} records - duplicates are resolved across all ${documentIds.length} file(s).`,
      { action: { label: 'Watch progress', onClick: () => navigate(`/pipeline/runs/${run.id}`) } });
    return run;
  };

  const upload = async () => {
    setUploading(true);
    setLastErrors([]);
    const form = new FormData();
    form.append('purpose', purpose);
    if (purpose === 'extraction' && expected) form.append('expectedCount', expected);
    if (purpose === 'extraction' && manifest.trim()) form.append('manifestText', manifest);
    files.forEach((f) => form.append('files', f));
    try {
      const totalBytes = files.reduce((a, f) => a + f.size, 0) || 1;
      const result = await api.documents.upload(form, (e) => {
        let loaded = e.loaded;
        const next = {};
        for (const f of files) { next[f.name] = Math.max(0, Math.min(100, Math.round((Math.min(loaded, f.size) / f.size) * 100))); loaded -= f.size; }
        setProgress(e.total ? next : { ...Object.fromEntries(files.map((f) => [f.name, Math.round((e.loaded / totalBytes) * 100)])) });
      });
      setLastErrors(result.errors ?? []);
      if (result.data.length) {
        toast.success(`${result.data.length} file(s) uploaded`, result.data.some((d) => d.duplicateOf) ? 'Some files were uploaded before (same SHA-256) - that is fine for a re-run.' : undefined);
        const duplicates = result.data.filter((d) => d.recordsWithoutText);
        if (duplicates.length) toast.warning('Some records have no notice_text', 'They will fail extraction and appear as failed in the run ledger.');
        if (purpose === 'extraction' && startAfter) await startRun(result.data.map((d) => d.id));
        if (purpose === 'inspection' && result.data.length === 1) navigate(`/ingestion/documents/${result.data[0].id}`);
      }
      setFiles([]);
      setExpected(''); setManifest('');
      history.reload();
    } catch (err) {
      toast.error('Upload failed', err);
    } finally {
      setUploading(false);
      setProgress({});
    }
  };

  const extractable = [...selected].filter((id) => history.data?.data.find((d) => d.id === id)?.type === 'scraper_json');
  const columns = [
    { key: 'name', header: 'File', sortKey: 'name', className: 'max-w-[22rem]', render: (d) => (
      <div className="min-w-0">
        <p className="truncate font-medium text-fg" title={d.name}>{d.name}</p>
        <p className="truncate text-xs text-fg-3">{d.scriptNames.join(', ') || d.type.toUpperCase()}</p>
      </div>
    ) },
    { key: 'purpose', header: 'Purpose', priority: 3, render: (d) => <Badge>{d.purpose}</Badge> },
    { key: 'records', header: 'Records', sortKey: 'records', align: 'right', priority: 2, render: (d) => (d.records === null ? '—' : formatNumber(d.records)) },
    { key: 'size', header: 'Size', sortKey: 'size', align: 'right', priority: 3, render: (d) => formatBytes(d.size) },
    { key: 'by', header: 'Uploaded by', priority: 4, render: (d) => d.uploadedBy?.name },
    { key: 'created', header: 'Uploaded', sortKey: 'created', priority: 2, className: 'whitespace-nowrap', render: (d) => formatDateTime(d.createdAt) },
    { key: 'status', header: 'Status', sortKey: 'status', render: (d) => <StatusBadge kind="document" value={d.status} /> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, render: (d) => (
      <Menu items={[
        { label: 'Details', onClick: () => navigate(`/ingestion/documents/${d.id}`) },
        d.type === 'scraper_json' && !['queued', 'processing'].includes(d.status) && { label: 'Start extraction run', icon: Play, onClick: () => startRun([d.id]).then(history.reload).catch((e) => toast.error('Cannot start', e)) },
        d.type !== 'scraper_json' && { label: 'Inspect', icon: FileSearch, onClick: () => navigate(`/ingestion/documents/${d.id}`) },
        { label: 'Download original', onClick: () => window.location.assign(api.documents.downloadUrl(d.id)) },
        isAdmin && { label: 'Delete', icon: Trash2, danger: true, onClick: () => setDeleting(d) },
      ]} trigger={({ toggle }) => <button type="button" onClick={(e) => { e.stopPropagation(); toggle(); }} className="rounded-md px-2 py-1 text-fg-3 hover:bg-surface-3 hover:text-fg" aria-label={`Actions for ${d.name}`}>•••</button>} />
    ) },
  ];

  return (
    <div className="mx-auto max-w-[110rem] space-y-6">
      <PageHeader title="Data Ingestion" description="Upload scraper exports (JSON) for extraction, or tender documents (PDF, ZIP, XLS/XLSX) to inspect them with the engine's parsers." />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader icon={UploadCloud} title="New upload" actions={(
            <SegmentedControl label="Upload purpose" value={purpose} onChange={(p) => { setPurpose(p); setFiles([]); }}
              options={[{ value: 'extraction', label: 'Scraper exports' }, { value: 'inspection', label: 'Documents' }]} />
          )} />
          <CardBody className="space-y-5">
            <Dropzone accept={accept} maxMb={(ext) => (ext === 'json' ? LIMITS.json : LIMITS.other)} files={files} progress={progress} disabled={uploading}
              onFiles={(list) => setFiles((current) => [...current, ...list.filter((f) => !current.some((c) => c.name === f.name && c.size === f.size))].slice(0, 20))}
              onRemove={(file) => setFiles((current) => current.filter((f) => f !== file))}
              hint={purpose === 'extraction' ? 'JSON arrays from the scrapers · up to 20 files · 100 MB each' : 'PDF, ZIP, XLS or XLSX · 60 MB each'} />
            {lastErrors.length > 0 && (
              <InlineAlert tone="bad" icon={AlertTriangle} title="Some files were rejected">
                <ul className="mt-1 space-y-0.5 text-xs">{lastErrors.map((e) => <li key={e.file}><strong>{e.file}</strong>: {e.detail}</li>)}</ul>
              </InlineAlert>
            )}
            {purpose === 'extraction' && (
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Expected record count (optional)" hint="The total the portal listing showed - PRISM reports the gap.">
                  {(id) => <Input id={id} type="number" min="1" inputMode="numeric" value={expected} onChange={(e) => setExpected(e.target.value)} />}
                </Field>
                <div className="space-y-3 pt-1">
                  <Checkbox label="Start an extraction run after upload" checked={startAfter} onChange={(e) => setStartAfter(e.target.checked)} />
                  <Checkbox label="Download & parse attachments (IREPS NIT, Mahatenders BOQ)" checked={useAttachments} onChange={(e) => setUseAttachments(e.target.checked)} />
                  <Checkbox label="Force re-extraction of unchanged records" checked={force} onChange={(e) => setForce(e.target.checked)} />
                </div>
                <Field label="Manifest of expected notices (optional)" className="md:col-span-2"
                  hint="Paste notice URLs or reference numbers from the portal listing (one per line or a JSON array). Missing ones are listed after the run.">
                  {(id) => <Textarea id={id} rows={3} value={manifest} onChange={(e) => setManifest(e.target.value)} placeholder={'https://portal.example/notice/123\nhttps://portal.example/notice/124'} />}
                </Field>
              </div>
            )}
            <div className="flex justify-end">
              <Button icon={purpose === 'extraction' && startAfter ? Play : UploadCloud} onClick={upload} loading={uploading} disabled={!files.length}>
                {purpose === 'extraction' ? (startAfter ? `Upload & start run (${files.length})` : `Upload ${files.length} file(s)`) : `Upload ${files.length} document(s)`}
              </Button>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader icon={Info} title="How ingestion works" />
          <CardBody className="space-y-3 text-sm text-fg-2">
            <p><strong className="text-fg">Zero-trust intake.</strong> Each file's type is decided by its magic bytes, not its name; only the engine's five input fields are kept from each record.</p>
            <p><strong className="text-fg">One run, exact ledger.</strong> Selecting several exports gives one run: re-crawled duplicates are resolved across all of them, and every input record ends up valid, review, failed, duplicate or unchanged.</p>
            <p><strong className="text-fg">Incremental.</strong> Records already extracted with the same content, engine version and a good attachment status are skipped as unchanged.</p>
            <p><strong className="text-fg">Documents.</strong> PDFs and BOQ workbooks are read by the engine's own parsers; candidate values come with page and evidence, and are never applied without you.</p>
            <p className="flex items-center gap-2 text-xs text-fg-3"><ListChecks className="size-4" />No crawling and no CAPTCHA solving: data comes from your scrapers' exports.</p>
          </CardBody>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Upload history" actions={extractable.length > 0 && (
          <Button size="sm" icon={Workflow} onClick={() => startRun(extractable).then(() => { setSelected(new Set()); history.reload(); }).catch((e) => toast.error('Cannot start the run', e))}>
            Start one run over {extractable.length} export(s)
          </Button>
        )} />
        <div className="flex flex-wrap gap-2 border-b border-border px-4 py-2.5">
          <SegmentedControl label="Purpose" value={filters.purpose ?? ''} onChange={(p) => update({ purpose: p })}
            options={[{ value: '', label: 'All' }, { value: 'extraction', label: 'Exports' }, { value: 'inspection', label: 'Documents' }, { value: 'attachment', label: 'Attachments' }]} />
        </div>
        <DataTable columns={columns} rows={history.data?.data} loading={history.loading} error={history.error} onRetry={history.reload}
          sort={filters.sort} order={filters.order} onSort={(sort, order) => update({ sort, order }, { resetPage: false })}
          selectable selected={selected} onSelectedChange={setSelected} onRowClick={(d) => navigate(`/ingestion/documents/${d.id}`)}
          cardTitle={(d) => d.name} cardBadge={(d) => <StatusBadge kind="document" value={d.status} />}
          cardMeta={(d) => [<span key="r">{d.records ? `${formatNumber(d.records)} records` : d.type.toUpperCase()}</span>, <span key="s">{formatBytes(d.size)}</span>, <span key="t">{formatDateTime(d.createdAt)}</span>]}
          footer={<Pagination meta={history.data?.meta} onPage={(page) => update({ page }, { resetPage: false })} onPageSize={(pageSize) => update({ pageSize })} />} />
      </Card>

      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name}?`} tone="danger" confirmLabel="Delete"
        description="Only documents never used by a run or an attachment can be deleted (traceability)."
        onConfirm={async () => { try { await api.documents.remove(deleting.id); toast.success('Document deleted'); history.reload(); } catch (e) { toast.error('Cannot delete', e); throw e; } }} />
    </div>
  );
}
