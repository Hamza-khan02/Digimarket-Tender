/**
 * PdfAnnotator - PDF.js viewer with a vector drawing layer (SVG).
 * Shapes are stored in page-relative coordinates (0..1), so they redraw sharply at any zoom
 * and on any screen. Pointer Events give mouse, touch and stylus support.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ArrowUpRight, ChevronLeft, ChevronRight, Eraser, Hand, Highlighter, Minus, Pen, Plus, Redo2, Save, Square, Trash2, Type, Undo2, X,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { cn, formatRelative } from '../../shared/lib/format.js';
import { Avatar, Button, ErrorState, IconButton, Input, Spinner } from '../../shared/ui/index.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const COLORS = ['#dc2626', '#d97706', '#16a34a', '#2563eb', '#7c3aed'];
const WIDTHS = { thin: 0.002, medium: 0.004, thick: 0.008 };
const TOOLS = [
  { id: 'pan', icon: Hand, label: 'Scroll (no drawing)' },
  { id: 'pen', icon: Pen, label: 'Pen' },
  { id: 'highlighter', icon: Highlighter, label: 'Highlighter' },
  { id: 'rect', icon: Square, label: 'Rectangle' },
  { id: 'arrow', icon: ArrowUpRight, label: 'Arrow' },
  { id: 'text', icon: Type, label: 'Text note' },
  { id: 'eraser', icon: Eraser, label: 'Eraser (unsaved shapes)' },
];

function ShapeView({ shape, w, h, onClick, erasable }) {
  const P = ([x, y]) => `${x * w},${y * h}`;
  const sw = (shape.width ?? 0.004) * w;
  const common = { stroke: shape.color, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round', onClick, style: erasable ? { cursor: 'pointer' } : undefined };
  switch (shape.type) {
    case 'pen': return <polyline points={shape.points.map(P).join(' ')} strokeWidth={sw} {...common} />;
    case 'highlighter': return <polyline points={shape.points.map(P).join(' ')} strokeWidth={sw} {...common} strokeOpacity={0.35} strokeLinecap="butt" />;
    case 'rect': {
      const [x1, y1] = shape.from; const [x2, y2] = shape.to;
      return <rect x={Math.min(x1, x2) * w} y={Math.min(y1, y2) * h} width={Math.abs(x2 - x1) * w} height={Math.abs(y2 - y1) * h} strokeWidth={sw} {...common} />;
    }
    case 'arrow': {
      const [x1, y1] = [shape.from[0] * w, shape.from[1] * h]; const [x2, y2] = [shape.to[0] * w, shape.to[1] * h];
      const angle = Math.atan2(y2 - y1, x2 - x1); const head = Math.max(10, sw * 4);
      const a1 = `${x2 - head * Math.cos(angle - 0.45)},${y2 - head * Math.sin(angle - 0.45)}`;
      const a2 = `${x2 - head * Math.cos(angle + 0.45)},${y2 - head * Math.sin(angle + 0.45)}`;
      return <g {...common}><line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={sw} /><polygon points={`${x2},${y2} ${a1} ${a2}`} fill={shape.color} strokeWidth={1} /></g>;
    }
    case 'text': return (
      <text x={shape.at[0] * w} y={shape.at[1] * h} fill={shape.color} fontSize={(shape.size ?? 0.018) * w} fontWeight="600" onClick={onClick}
        style={{ paintOrder: 'stroke', stroke: 'white', strokeWidth: 3, cursor: erasable ? 'pointer' : undefined }}>{shape.text}</text>
    );
    default: return null;
  }
}

export function PdfAnnotator({ tenderId, attachment, onClose }) {
  const { canOperate, user } = useAuth();
  const toast = useToast();
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState(canOperate ? 'pen' : 'pan');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState('medium');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState([]);       // unsaved shapes for the current page
  const [redo, setRedo] = useState([]);
  const [current, setCurrent] = useState(null); // shape being drawn
  const [saved, setSaved] = useState([]);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const renderTask = useRef(null);

  const loadSaved = useCallback(() => api.tenders.annotations(tenderId, { attachmentId: attachment.id, target: 'pdf' })
    .then((r) => setSaved(r.data)).catch(() => {}), [tenderId, attachment.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(api.tenders.attachmentFileUrl(tenderId, attachment.id, true), { credentials: 'same-origin' });
        if (!response.ok) throw new Error(response.status === 404 ? 'The file is not available (download failed or not cached yet).' : `HTTP ${response.status}`);
        const data = await response.arrayBuffer();
        const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
        if (!cancelled) setDoc(pdf);
      } catch (err) {
        if (!cancelled) setError({ title: 'Cannot open the PDF', detail: err.message });
      }
    })();
    loadSaved();
    return () => { cancelled = true; };
  }, [tenderId, attachment.id, loadSaved]);

  const renderPage = useCallback(async () => {
    if (!doc || !canvasRef.current || !wrapRef.current) return;
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const fit = Math.max(320, wrapRef.current.clientWidth - 32) / base.width;
    const viewport = page.getViewport({ scale: fit * zoom });
    const dpr = window.devicePixelRatio || 1;
    const canvas = canvasRef.current;
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    renderTask.current?.cancel();
    const task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
    renderTask.current = task;
    try { await task.promise; } catch { /* cancelled by a newer render */ }
    setSize({ w: viewport.width, h: viewport.height });
  }, [doc, pageNumber, zoom]);

  useEffect(() => { renderPage(); }, [renderPage]);
  useEffect(() => {
    const onResize = () => renderPage();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [renderPage]);
  useEffect(() => { setDraft([]); setRedo([]); }, [pageNumber]);

  const point = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)), Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))];
  };
  const onDown = (e) => {
    if (!canOperate || tool === 'pan' || tool === 'eraser') return;
    e.preventDefault();
    const p = point(e);
    if (tool === 'text') {
      if (!text.trim()) { toast.info('Type the note text in the toolbar first'); return; }
      setDraft((d) => [...d, { type: 'text', at: p, text: text.trim(), color, size: 0.018 }]);
      setRedo([]);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const w = WIDTHS[width] * (tool === 'highlighter' ? 4 : 1);
    setCurrent(tool === 'pen' || tool === 'highlighter' ? { type: tool, points: [p, p], color, width: w } : { type: tool, from: p, to: p, color, width: w });
  };
  const onMove = (e) => {
    if (!current) return;
    const p = point(e);
    setCurrent((s) => (s.points ? { ...s, points: [...s.points, p] } : { ...s, to: p }));
  };
  const onUp = () => {
    if (!current) return;
    const tiny = current.points ? current.points.length < 3 : Math.hypot(current.to[0] - current.from[0], current.to[1] - current.from[1]) < 0.005;
    if (!tiny) { setDraft((d) => [...d, { ...current, points: current.points?.filter((_, i, a) => i % 2 === 0 || i === a.length - 1) }].map((s) => (s.points ? s : { ...s, points: undefined }))); setRedo([]); }
    setCurrent(null);
  };
  const undo = () => setDraft((d) => { if (!d.length) return d; setRedo((r) => [...r, d[d.length - 1]]); return d.slice(0, -1); });
  const redoOne = () => setRedo((r) => { if (!r.length) return r; setDraft((d) => [...d, r[r.length - 1]]); return r.slice(0, -1); });

  const save = async () => {
    if (!draft.length) return;
    setSaving(true);
    try {
      const shapes = draft.map(({ points, ...s }) => (points ? { ...s, points } : s));
      await api.tenders.addAnnotation(tenderId, { target: 'pdf', attachmentId: attachment.id, pageNumber, shapes, color });
      setDraft([]); setRedo([]);
      toast.success('Drawing saved', 'Other reviewers can see it now.');
      loadSaved();
    } catch (err) {
      toast.error('Could not save the drawing', err);
    } finally {
      setSaving(false);
    }
  };
  const removeSaved = async (annotation) => {
    try { await api.annotations.remove(annotation.id); loadSaved(); } catch (err) { toast.error('Could not delete', err); }
  };

  const pageSaved = useMemo(() => saved.filter((a) => a.pageNumber === pageNumber), [saved, pageNumber]);
  const touchAction = canOperate && tool !== 'pan' ? 'none' : 'auto';

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-surface-2" role="dialog" aria-modal="true" aria-label={`Drawing on ${attachment.fileName ?? 'PDF'}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <p className="mr-2 min-w-0 flex-1 truncate text-sm font-semibold text-fg">{attachment.fileName ?? 'Attachment'} <span className="font-normal text-fg-3">· draw &amp; annotate</span></p>
        {canOperate && (
          <>
            <div className="flex items-center rounded-lg border border-border bg-surface-2 p-0.5" role="radiogroup" aria-label="Drawing tool">
              {TOOLS.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={tool === t.id} aria-label={t.label} title={t.label} onClick={() => setTool(t.id)}
                  className={cn('inline-flex size-8 items-center justify-center rounded-md', tool === t.id ? 'bg-surface text-fg shadow-sm' : 'text-fg-3 hover:text-fg')}>
                  <t.icon className="size-4" />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
              {COLORS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Colour ${c}`} onClick={() => setColor(c)}
                  className={cn('size-6 rounded-full ring-2 ring-offset-2 ring-offset-surface', color === c ? 'ring-fg' : 'ring-transparent')} style={{ background: c }} />
              ))}
            </div>
            <select aria-label="Stroke width" value={width} onChange={(e) => setWidth(e.target.value)} className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-fg">
              <option value="thin">Thin</option><option value="medium">Medium</option><option value="thick">Thick</option>
            </select>
            {tool === 'text' && <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Note text, then click the page" className="h-8 w-56 text-xs" maxLength={500} />}
            <IconButton icon={Undo2} label="Undo" size="sm" onClick={undo} disabled={!draft.length} />
            <IconButton icon={Redo2} label="Redo" size="sm" onClick={redoOne} disabled={!redo.length} />
            <Button size="sm" icon={Save} onClick={save} loading={saving} disabled={!draft.length}>Save{draft.length ? ` (${draft.length})` : ''}</Button>
          </>
        )}
        <IconButton icon={X} label="Close viewer" onClick={() => { if (!draft.length || window.confirm('Discard unsaved drawings?')) onClose(); }} />
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={wrapRef} className="min-w-0 flex-1 overflow-auto p-4">
          {error ? <ErrorState problem={error} /> : !doc ? <div className="flex h-full items-center justify-center"><Spinner className="size-8" /></div> : (
            <div className="relative mx-auto w-fit shadow-pop">
              <canvas ref={canvasRef} className="block bg-white" />
              {size.w > 0 && (
                <svg className="absolute inset-0" width={size.w} height={size.h} style={{ touchAction, cursor: canOperate && tool !== 'pan' ? (tool === 'eraser' ? 'cell' : 'crosshair') : 'default' }}
                  onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-hidden>
                  {pageSaved.flatMap((a) => a.shapes.map((s, i) => <ShapeView key={`${a.id}-${i}`} shape={s} w={size.w} h={size.h} />))}
                  {draft.map((s, i) => (
                    <ShapeView key={`d${i}`} shape={s} w={size.w} h={size.h} erasable={tool === 'eraser'}
                      onClick={tool === 'eraser' ? () => setDraft((d) => d.filter((_, k) => k !== i)) : undefined} />
                  ))}
                  {current && <ShapeView shape={current} w={size.w} h={size.h} />}
                </svg>
              )}
            </div>
          )}
        </div>

        <aside className="hidden w-72 shrink-0 flex-col border-l border-border bg-surface lg:flex">
          <p className="border-b border-border px-4 py-3 text-sm font-semibold text-fg">Drawings on page {pageNumber}</p>
          <ul className="flex-1 divide-y divide-border overflow-y-auto">
            {pageSaved.length === 0 && <li className="px-4 py-6 text-center text-xs text-fg-3">No saved drawings on this page yet.</li>}
            {pageSaved.map((a) => (
              <li key={a.id} className="flex items-center gap-2.5 px-4 py-2.5">
                <Avatar name={a.author.name} size="sm" />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="truncate font-medium text-fg">{a.author.name}</p>
                  <p className="text-fg-3">{a.shapes.length} shape(s) · {formatRelative(a.createdAt)}</p>
                </div>
                {(a.mine || user?.role === 'Admin') && canOperate && <IconButton icon={Trash2} size="sm" label="Delete drawing" onClick={() => removeSaved(a)} />}
              </li>
            ))}
          </ul>
        </aside>
      </div>

      {doc && (
        <div className="flex items-center justify-center gap-2 border-t border-border bg-surface px-3 py-2 safe-bottom">
          <IconButton icon={ChevronLeft} label="Previous page" size="sm" disabled={pageNumber <= 1} onClick={() => setPageNumber((p) => p - 1)} />
          <span className="min-w-24 text-center text-xs text-fg-2 tabular">Page {pageNumber} / {doc.numPages}</span>
          <IconButton icon={ChevronRight} label="Next page" size="sm" disabled={pageNumber >= doc.numPages} onClick={() => setPageNumber((p) => p + 1)} />
          <span className="mx-2 h-5 w-px bg-border" aria-hidden />
          <IconButton icon={Minus} label="Zoom out" size="sm" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} />
          <span className="min-w-12 text-center text-xs text-fg-2 tabular">{Math.round(zoom * 100)}%</span>
          <IconButton icon={Plus} label="Zoom in" size="sm" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))} />
        </div>
      )}
    </div>,
    document.body,
  );
}
