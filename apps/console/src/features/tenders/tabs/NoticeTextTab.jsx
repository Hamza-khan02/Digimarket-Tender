/**
 * Notice text exactly as the engine produced it.
 * * "Page" view: scraped HTML inside a fully sandboxed iframe (no scripts, no same-origin,
 *   own CSP) - untrusted markup can never touch the console.
 * * "Text" view: plain text rendered by React (escaped), where reviewers select passages to
 *   highlight with a comment (stored as character ranges = notice_text annotations).
 */
import { useMemo, useState } from 'react';
import { Highlighter, MessageSquareQuote, Trash2 } from 'lucide-react';
import { useAuth } from '../../../app/providers/AuthProvider.jsx';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { useApi } from '../../../shared/hooks/index.js';
import { formatNumber, formatRelative } from '../../../shared/lib/format.js';
import { Button, Card, CardHeader, ErrorState, IconButton, Input, SegmentedControl, Skeleton } from '../../../shared/ui/index.js';

const SANDBOX_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; form-action 'none'";

function toPlainText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html'); // inert document: scripts never run
  doc.querySelectorAll('script, style, noscript, template, iframe, object').forEach((n) => n.remove());
  return (doc.body?.innerText ?? doc.body?.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

export function NoticeTextTab({ tender: t }) {
  const { canOperate, user } = useAuth();
  const toast = useToast();
  const notice = useApi(() => api.tenders.noticeText(t.id), [t.id]);
  const highlights = useApi(() => api.tenders.annotations(t.id, { target: 'notice_text' }), [t.id]);
  const [view, setView] = useState('text');
  const [selection, setSelection] = useState(null);
  const [note, setNote] = useState('');

  const html = notice.data?.text ?? '';
  const plain = useMemo(() => (html ? toPlainText(html) : ''), [html]);
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">
    <style>body{font:14px/1.55 system-ui,sans-serif;color:#0f172a;margin:16px}table{border-collapse:collapse}td,th{border:1px solid #e2e8f0;padding:4px 6px;vertical-align:top}</style>
    </head><body>${html}</body></html>`;

  const ranges = useMemo(() => (highlights.data?.data ?? [])
    .flatMap((a) => a.shapes.filter((s) => s.type === 'range').map((s) => ({ ...s, annotation: a })))
    .sort((a, b) => a.start - b.start), [highlights.data]);

  const segments = useMemo(() => {
    const out = [];
    let cursor = 0;
    for (const r of ranges) {
      if (r.start < cursor || r.end > plain.length) continue;
      if (r.start > cursor) out.push({ text: plain.slice(cursor, r.start) });
      out.push({ text: plain.slice(r.start, r.end), range: r });
      cursor = r.end;
    }
    out.push({ text: plain.slice(cursor) });
    return out;
  }, [plain, ranges]);

  const captureSelection = () => {
    const sel = window.getSelection();
    const container = document.getElementById('notice-plain');
    if (!sel || sel.isCollapsed || !container?.contains(sel.anchorNode)) { setSelection(null); return; }
    const range = sel.getRangeAt(0);
    const pre = range.cloneRange();
    pre.selectNodeContents(container);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const quote = range.toString();
    if (quote.trim().length < 3) return;
    setSelection({ start, end: start + quote.length, quote: quote.slice(0, 1000) });
  };

  const saveHighlight = async () => {
    try {
      await api.tenders.addAnnotation(t.id, { target: 'notice_text', shapes: [{ type: 'range', ...selection }], note: note.trim() || null, color: '#d97706' });
      setSelection(null); setNote('');
      window.getSelection()?.removeAllRanges();
      highlights.reload();
      toast.success('Highlight saved');
    } catch (err) { toast.error('Could not save the highlight', err); }
  };

  if (notice.error) return <Card><ErrorState problem={notice.error} onRetry={notice.reload} /></Card>;
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <Card className="overflow-hidden">
        <CardHeader title="Notice text" subtitle={notice.data ? `${formatNumber(notice.data.length)} characters · raw page${t.attachmentStatus === 'ok' ? ' + attachment text' : ''}` : 'Loading…'}
          actions={<SegmentedControl label="View" value={view} onChange={setView} options={[{ value: 'text', label: 'Text & highlights' }, { value: 'page', label: 'Original page' }]} />} />
        {!notice.data ? <div className="space-y-2 p-5">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-4" />)}</div>
          : view === 'page' ? (
            <iframe title="Scraped notice page (sandboxed)" sandbox="" srcDoc={srcDoc} referrerPolicy="no-referrer" className="h-[70vh] w-full bg-white" />
          ) : (
            <div className="relative">
              <div id="notice-plain" onMouseUp={canOperate ? captureSelection : undefined} onTouchEnd={canOperate ? captureSelection : undefined}
                className="max-h-[70vh] overflow-y-auto p-5 text-sm leading-relaxed whitespace-pre-wrap text-fg-2">
                {segments.map((s, i) => (s.range ? (
                  <mark key={i} className="rounded bg-warn-soft px-0.5 text-fg" title={`${s.range.annotation.author.name}${s.range.annotation.note ? `: ${s.range.annotation.note}` : ''}`}>{s.text}</mark>
                ) : <span key={i}>{s.text}</span>))}
              </div>
              {selection && (
                <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur">
                  <Highlighter className="size-4 text-warn" aria-hidden />
                  <span className="max-w-60 truncate text-xs text-fg-3">“{selection.quote}”</span>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Comment (optional)" className="h-8 min-w-40 flex-1 text-xs" maxLength={1000} />
                  <Button size="sm" onClick={saveHighlight}>Highlight</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>Cancel</Button>
                </div>
              )}
            </div>
          )}
      </Card>

      <Card>
        <CardHeader icon={MessageSquareQuote} title="Highlights" subtitle={canOperate ? 'Select text in the text view to add one' : undefined} />
        <ul className="divide-y divide-border">
          {ranges.length === 0 && <li className="px-5 py-6 text-center text-xs text-fg-3">No highlights yet.</li>}
          {ranges.map((r) => (
            <li key={`${r.annotation.id}-${r.start}`} className="px-4 py-3 text-xs sm:px-5">
              <p className="line-clamp-3 border-l-2 border-warn pl-2 text-fg-2">“{r.quote}”</p>
              {r.annotation.note && <p className="mt-1.5 text-fg">{r.annotation.note}</p>}
              <div className="mt-1.5 flex items-center justify-between text-fg-3">
                <span>{r.annotation.author.name} · {formatRelative(r.annotation.createdAt)}</span>
                {canOperate && (r.annotation.mine || user?.role === 'Admin') && (
                  <IconButton icon={Trash2} size="sm" label="Delete highlight" onClick={async () => { await api.annotations.remove(r.annotation.id); highlights.reload(); }} />
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
