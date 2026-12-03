import { lazy, Suspense, useRef, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, FileScan, PenLine, RefreshCw, ScanText, UploadCloud } from 'lucide-react';
import { useAuth } from '../../../app/providers/AuthProvider.jsx';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { formatBytes, formatDateTime } from '../../../shared/lib/format.js';
import { Badge, Button, Card, EmptyState, Modal, PageLoader, ProgressBar, StatusBadge } from '../../../shared/ui/index.js';

const PdfAnnotator = lazy(() => import('../../annotations/PdfAnnotator.jsx').then((m) => ({ default: m.PdfAnnotator })));
const ROLE_LABEL = { nit_pdf: 'NIT PDF', tender_zip: 'Tender ZIP / BOQ', other: 'Other' };
const SOURCE_LABEL = { network: 'downloaded', cache: 'from cache', 'engine-cache': 'from engine cache', manual: 'manual upload' };

export function AttachmentsTab({ tender: t, onChanged }) {
  const { canOperate } = useAuth();
  const toast = useToast();
  const [viewing, setViewing] = useState(null);
  const [ocr, setOcr] = useState(null);
  const [progress, setProgress] = useState({});
  const fileInputs = useRef({});

  const retry = async (a) => {
    try {
      const r = await api.tenders.retryAttachment(t.id, a.id);
      toast.success('Re-download queued', `Run #${r.runId}`);
    } catch (err) { toast.error('Could not retry', err); }
  };
  const upload = async (a, file) => {
    if (!file) return;
    try {
      setProgress((p) => ({ ...p, [a.id]: 0 }));
      const r = await api.tenders.uploadAttachment(t.id, a.id, file, (e) => setProgress((p) => ({ ...p, [a.id]: e.total ? Math.round((e.loaded / e.total) * 100) : 0 })));
      toast.success('File uploaded - reprocessing', `Run #${r.runId} will use your file for this attachment.`);
      onChanged();
    } catch (err) {
      toast.error('Upload rejected', err);
    } finally {
      setProgress((p) => { const next = { ...p }; delete next[a.id]; return next; });
    }
  };
  const showOcr = async (a) => {
    try { setOcr((await api.tenders.attachmentOcr(t.id, a.id)).text); } catch (err) { toast.error('No OCR text', err); }
  };

  if (!t.attachments.length) return <Card><EmptyState icon={FileScan} title="No attachments on this record" description="The scraper did not capture any documents for this notice." /></Card>;

  return (
    <div className="space-y-4">
      {!t.capabilities.attachmentActions && (
        <p className="text-sm text-fg-3">The engine reads attachments only for IREPS (NIT PDF) and Mahatenders tender notices (BOQ archive). Others are listed for reference.</p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {t.attachments.map((a) => {
          const isPdf = (a.fileType ?? '').toLowerCase() === 'pdf' || a.role === 'nit_pdf' || /\.pdf($|\?)/i.test(a.url);
          const actionable = canOperate && t.capabilities.attachmentActions && a.processable;
          return (
            <Card key={a.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-fg" title={a.fileName ?? a.url}>{a.fileName ?? a.description ?? 'Attachment'}</p>
                  {a.description && a.fileName && <p className="truncate text-xs text-fg-3">{a.description}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone={a.processable ? 'accent' : 'neutral'}>{ROLE_LABEL[a.role]}</Badge>
                    {a.source && <Badge>{SOURCE_LABEL[a.source] ?? a.source}</Badge>}
                    {a.size !== null && <Badge>{formatBytes(a.size)}</Badge>}
                  </div>
                </div>
                <StatusBadge kind="attachment" value={a.status} />
              </div>
              {(a.help || a.detail) && (
                <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs">
                  {a.help && <p className="text-fg-2">{a.help}</p>}
                  {a.detail && <p className="mt-0.5 font-mono break-all text-fg-3">{a.detail}</p>}
                </div>
              )}
              {a.sharedWithOtherTenders > 0 && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="size-3.5" />The same file (SHA-256) is attached to {a.sharedWithOtherTenders} other tender(s) - check it belongs here.</p>
              )}
              <p className="mt-2 text-xs text-fg-3">{a.attempts ? `${a.attempts} attempt(s) · last ${formatDateTime(a.lastAttemptAt)}` : 'Not attempted'}{a.sha256 && ` · sha256 ${a.sha256.slice(0, 12)}…`}</p>
              {progress[a.id] !== undefined && <div className="mt-3"><ProgressBar value={progress[a.id]} label="Upload progress" /></div>}
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {a.sha256 && isPdf && <Button size="sm" icon={PenLine} onClick={() => setViewing(a)}>View &amp; draw</Button>}
                {a.sha256 && <a href={api.tenders.attachmentFileUrl(t.id, a.id)}><Button size="sm" variant="secondary" icon={Download}>Download</Button></a>}
                {a.hasOcr && <Button size="sm" variant="secondary" icon={ScanText} onClick={() => showOcr(a)}>OCR text</Button>}
                {actionable && <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => retry(a)}>Retry download</Button>}
                {actionable && (
                  <>
                    <input ref={(el) => { fileInputs.current[a.id] = el; }} type="file" className="hidden"
                      accept={a.role === 'nit_pdf' ? 'application/pdf,.pdf' : '.zip,.xls,.xlsx'} onChange={(e) => { upload(a, e.target.files?.[0]); e.target.value = ''; }} />
                    <Button size="sm" variant="secondary" icon={UploadCloud} onClick={() => fileInputs.current[a.id]?.click()}>
                      {['blocked', 'archived', 'failed'].includes(a.status) ? 'Upload correct file' : 'Replace file'}
                    </Button>
                  </>
                )}
                <a href={a.url} target="_blank" rel="noopener noreferrer nofollow" className="ml-auto self-center text-xs text-fg-3 hover:text-fg">
                  <span className="inline-flex items-center gap-1">Source link <ExternalLink className="size-3" /></span>
                </a>
              </div>
            </Card>
          );
        })}
      </div>
      {viewing && <Suspense fallback={<PageLoader />}><PdfAnnotator tenderId={t.id} attachment={viewing} onClose={() => setViewing(null)} /></Suspense>}
      <Modal open={ocr !== null} onClose={() => setOcr(null)} title="OCR text (scanned PDF)" size="xl" description="Machine-read text for manual review - it was not merged into any field.">
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-surface-2 p-3 text-xs whitespace-pre-wrap text-fg-2">{ocr}</pre>
      </Modal>
      <p className="text-xs text-fg-3">Downloads run on the server through an egress guard that blocks internal addresses. Blocked or archived files can be uploaded manually; the tender is then reprocessed automatically.</p>
    </div>
  );
}
