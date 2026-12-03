/** One extracted tender: status, JSON / Fields / Review / Documents tabs, copy and download. */
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Download, FileJson, Info, ListTree, Paperclip, Sparkles } from 'lucide-react';
import { api } from '../../../shared/api/api.js';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { messageOf } from '../../../shared/api/http.js';
import { cn } from '../../../shared/lib/format.js';
import { Badge, Button, Tabs } from '../../../shared/ui/index.js';
import { aiPathSet, MODE_LABEL, REASON_TEXT, usageSummary } from '../lib/format.js';
import { Marker, RecordJson } from './RecordJson.jsx';

const DOC_STATUS = {
  ok: { label: 'read', tone: 'ok' },
  engine: { label: 'engine', tone: 'info' },
  blocked: { label: 'blocked', tone: 'bad' },
  archived: { label: 'archived', tone: 'warn' },
  failed: { label: 'failed', tone: 'bad' },
  unsupported: { label: 'unsupported', tone: 'neutral' },
  skipped: { label: 'skipped', tone: 'neutral' },
  pending: { label: 'pending', tone: 'neutral' },
};

function DocumentsTable({ report }) {
  return (
    <div className="space-y-2 text-xs" data-testid="documents-tab">
      {report.expected_missing?.length > 0 && (
        <p className="rounded-md bg-warn-soft px-2 py-1.5 text-warn">Expected but not attached: {report.expected_missing.map((k) => k.toUpperCase()).join(', ')}</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left">
          <thead className="text-fg-3">
            <tr><th className="py-1 pr-2 font-medium">Attachment</th><th className="py-1 pr-2 font-medium">Kind</th>
              <th className="py-1 pr-2 font-medium">Status</th><th className="py-1 pr-2 font-medium">Pages</th><th className="py-1 font-medium">Detail</th></tr>
          </thead>
          <tbody>
            {report.documents.map((doc) => {
              const status = DOC_STATUS[doc.status] ?? DOC_STATUS.skipped;
              return (
                <tr key={doc.url} className="border-t border-border align-top">
                  <td className="max-w-[14rem] py-1.5 pr-2">
                    <a href={doc.url} target="_blank" rel="noreferrer noopener" className="break-all text-accent-text hover:underline">{doc.name}</a>
                    {doc.critical && <span className="ml-1 text-[10px] text-warn">critical</span>}
                  </td>
                  <td className="py-1.5 pr-2 text-fg-2">{doc.kind}</td>
                  <td className="py-1.5 pr-2"><Badge tone={status.tone}>{doc.status === 'blocked' ? doc.block_kind.replace(/_/g, ' ') : status.label}</Badge></td>
                  <td className="py-1.5 pr-2 whitespace-nowrap text-fg-2">
                    {doc.pages || '-'}{doc.ocr_pages > 0 && ` (${doc.ocr_pages} OCR${doc.ocr_confidence != null ? `, ${Math.round(doc.ocr_confidence * 100)}%` : ''})`}
                  </td>
                  <td className="py-1.5 text-fg-3">{doc.detail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {report.fields_from_documents?.length > 0 && <p className="text-fg-3">Filled from attachments: {report.fields_from_documents.join(', ')}</p>}
    </div>
  );
}

function dedupe(reasons = []) {
  const seen = new Set();
  return reasons.filter((r) => {
    const key = `${r.path || r.field}|${r.reason}|${r.reason === 'schema_violation' ? r.detail : ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function preview(value) {
  if (value === null || value === undefined) return 'null';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

export function ResultStatus({ status }) {
  return status === 'valid'
    ? <Badge tone="ok" icon={CheckCircle2}>Valid</Badge>
    : <Badge tone="warn" icon={AlertTriangle}>Needs review</Badge>;
}

export function ResultCard({ result }) {
  const toast = useToast();
  const reasons = useMemo(() => dedupe(result.review_reasons), [result.review_reasons]);
  const aiPaths = useMemo(() => aiPathSet(result.ai_fields), [result.ai_fields]);
  const topLevelAi = useMemo(() => new Set([...aiPaths].map((p) => p.split('.')[0])), [aiPaths]);
  const docPaths = useMemo(() => new Set(result.document_fields ?? []), [result.document_fields]);
  const documents = result.documents?.documents ?? [];
  const [tab, setTab] = useState('json');
  const [copied, setCopied] = useState('idle');
  const [treeVersion, setTreeVersion] = useState(0);
  const [expandAll, setExpandAll] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const record = result.record ?? {};

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await api.assistant.resultText(result.result_id)); // complete record (the view may be shortened)
      setCopied('done');
    } catch {
      setCopied('error');
    }
    setTimeout(() => setCopied('idle'), 1800);
  };
  const download = async () => {
    setDownloading(true);
    try {
      await api.assistant.downloadResult(result.result_id);
    } catch (err) {
      toast.error('Download failed', messageOf(err));
    } finally {
      setDownloading(false);
    }
  };

  const tabs = [
    { value: 'json', label: 'JSON', icon: FileJson },
    { value: 'fields', label: 'Fields', icon: ListTree },
    reasons.length > 0 && { value: 'review', label: 'Review', icon: AlertTriangle, count: reasons.length },
    documents.length > 0 && { value: 'documents', label: 'Documents', icon: Paperclip, count: documents.length },
  ];

  return (
    <div className="mt-3 min-w-0 overflow-hidden rounded-xl border border-border bg-surface" data-testid="result-card">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <ResultStatus status={result.status} />
        <span className="text-sm text-fg-2">{result.field_count} fields generated{result.schema_valid ? ' · schema-valid' : ' · schema errors'}</span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs sm:ml-auto">
          <Badge className="font-mono">{result.script_name}</Badge>
          <Badge tone="info">{MODE_LABEL[result.mode] ?? result.mode}</Badge>
          {result.ai_fields?.length > 0 && <Badge tone="accent" icon={Sparkles}>{result.ai_fields.length} AI-filled</Badge>}
        </span>
      </div>
      <div className="mt-2 flex items-end gap-2 px-2">
        <Tabs tabs={tabs} value={tab} onChange={setTab} className="min-w-0 flex-1" />
        {tab === 'json' && (
          <button type="button" className="mb-2 shrink-0 text-xs text-fg-3 hover:text-fg" onClick={() => { setExpandAll((v) => !v); setTreeVersion((v) => v + 1); }}>
            {expandAll ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      <div className="max-h-[26rem] overflow-auto bg-surface-2/60 px-4 py-3">
        {tab === 'json' && <RecordJson value={record} aiPaths={aiPaths} docPaths={docPaths} expandDepth={expandAll ? 99 : 1} version={treeVersion} />}
        {tab === 'fields' && (
          <table className="w-full text-left text-xs">
            <thead className="text-fg-3"><tr><th className="py-1 pr-3 font-medium">Field</th><th className="py-1 font-medium">Value</th></tr></thead>
            <tbody>
              {Object.entries(record).map(([key, value]) => (
                <tr key={key} className="border-t border-border align-top">
                  <td className="j-key py-1.5 pr-3 font-mono whitespace-nowrap">{key}{docPaths.has(key) && <Marker kind="doc" />}{topLevelAi.has(key) && <Marker kind="ai" />}</td>
                  <td className="py-1.5 font-mono break-all text-fg-2">{preview(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'documents' && result.documents && <DocumentsTable report={result.documents} />}
        {tab === 'review' && (
          <ul className="space-y-2 text-sm">
            {reasons.map((r, i) => (
              <li key={`${r.reason}-${i}`} className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                <div className="min-w-0">
                  <span className="j-key font-mono text-xs">{r.path || r.field}</span>
                  <div className="text-fg-2">{REASON_TEXT[r.reason] ?? r.reason.replace(/_/g, ' ')}</div>
                  {r.detail && <div className="mt-0.5 text-xs break-words text-fg-3">{r.detail}</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {result.truncated_fields?.length > 0 && tab === 'json' && (
        <p className="flex items-center gap-1.5 border-t border-border px-4 py-1.5 text-[11px] text-fg-3">
          <Info className="size-3" aria-hidden /> {result.truncated_fields.join(', ')} shortened here — Copy and Download include the full value.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-border px-3 py-2 text-sm">
        <Button variant="ghost" size="sm" icon={copied === 'done' ? Check : Copy} onClick={copy}>
          {copied === 'done' ? 'Copied' : copied === 'error' ? 'Copy failed' : 'Copy JSON'}
        </Button>
        <Button variant="ghost" size="sm" icon={Download} loading={downloading} onClick={download}>Download JSON</Button>
        <span className={cn('text-xs text-fg-3 sm:ml-auto')} data-testid="usage-footer">
          {usageSummary(result.usage, result.mode)}
          {typeof result.elapsed_s === 'number' && ` · ${result.elapsed_s.toFixed(1)}s`}
          {result.attachment?.status && result.attachment.status !== 'not_required' && ` · attachment: ${result.attachment.status}`}
        </span>
      </div>
    </div>
  );
}
