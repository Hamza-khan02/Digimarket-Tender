/** Ctrl/⌘+K command palette: pages, quick actions and live search across tenders, runs, sources, documents. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { CornerDownLeft, FileStack, FileText, Globe2, Moon, Search, Sparkles, Sun, UploadCloud, Workflow } from 'lucide-react';
import { useAuth } from '../app/providers/AuthProvider.jsx';
import { useTheme } from '../app/providers/ThemeProvider.jsx';
import { api } from '../shared/api/api.js';
import { useDebounce } from '../shared/hooks/index.js';
import { cn, tenderCode } from '../shared/lib/format.js';
import { Kbd, Spinner, StatusBadge } from '../shared/ui/index.js';
import { allNavItems } from './navigation.js';

export function CommandPalette({ open, onClose }) {
  const navigate = useNavigate();
  const { user, canOperate } = useAuth();
  const theme = useTheme();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const debounced = useDebounce(q, 220);

  useEffect(() => {
    if (open) { setQ(''); setResults(null); setActive(0); setTimeout(() => inputRef.current?.focus(), 10); }
  }, [open]);

  useEffect(() => {
    if (debounced.trim().length < 2) { setResults(null); return undefined; }
    const controller = new AbortController();
    setLoading(true);
    api.workspace.search(debounced.trim(), controller.signal).then(setResults).catch(() => {}).finally(() => setLoading(false));
    return () => controller.abort();
  }, [debounced]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const pages = allNavItems(user?.role).filter((i) => !needle || i.label.toLowerCase().includes(needle))
      .map((i) => ({ id: `page:${i.to}`, group: 'Pages', label: i.label, icon: i.icon, run: () => navigate(i.to) }));
    const actions = [
      canOperate && { id: 'act:upload', group: 'Actions', label: 'Upload scraper exports', icon: UploadCloud, run: () => navigate('/ingestion') },
      canOperate && { id: 'act:assistant', group: 'Actions', label: 'Ask the AI assistant', icon: Sparkles,
        run: () => window.dispatchEvent(new CustomEvent('prism:assistant-open', { detail: { tab: 'inputs' } })) },
      { id: 'act:mode', group: 'Actions', label: theme.isDark ? 'Switch to light mode' : 'Switch to dark mode', icon: theme.isDark ? Sun : Moon,
        run: () => theme.update({ mode: theme.isDark ? 'light' : 'dark' }) },
    ].filter(Boolean).filter((a) => !needle || a.label.toLowerCase().includes(needle));
    const found = results ? [
      ...results.tenders.map((t) => ({ id: `t:${t.Id}`, group: 'Tenders', label: t.Title || tenderCode(t.Id), meta: `${tenderCode(t.Id)} · ${t.NoticeNo ?? ''} · ${t.SourceName ?? ''}`,
        icon: FileStack, badge: <StatusBadge value={t.Status} />, run: () => navigate(`/tenders/${t.Id}`) })),
      ...results.runs.map((r) => ({ id: `r:${r.Id}`, group: 'Runs', label: `Run #${r.Id}`, meta: r.RunType, icon: Workflow, badge: <StatusBadge kind="run" value={r.Status} />, run: () => navigate(`/pipeline/runs/${r.Id}`) })),
      ...results.sources.map((s) => ({ id: `s:${s.Id}`, group: 'Sources', label: s.DisplayName, meta: s.Family, icon: Globe2, run: () => navigate(`/sources/${s.Id}`) })),
      ...results.documents.map((d) => ({ id: `d:${d.Id}`, group: 'Documents', label: d.OriginalName, meta: d.Purpose, icon: FileText, run: () => navigate(`/ingestion/documents/${d.Id}`) })),
    ] : [];
    return [...found, ...pages, ...actions];
  }, [q, results, user?.role, canOperate, navigate, theme]);

  useEffect(() => setActive(0), [items.length]);

  if (!open) return null;
  const choose = (item) => { onClose(); item.run(); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && items[active]) { e.preventDefault(); choose(items[active]); }
    if (e.key === 'Escape') onClose();
  };
  let lastGroup = null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 pt-[8vh] sm:pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface shadow-pop animate-[pop-in_140ms_ease-out]">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-5 text-fg-3" aria-hidden />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search tenders by title, reference or TND-…, runs, sources…"
            className="h-14 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-3" aria-label="Search" role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={items[active]?.id} />
          {loading && <Spinner className="size-4" />}
          <Kbd>Esc</Kbd>
        </div>
        <ul id="palette-list" role="listbox" className="max-h-[min(60vh,28rem)] overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-fg-3">{q.trim().length < 2 ? 'Type at least two characters' : 'No matches'}</li>}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <li key={item.id} role="presentation">
                {header && <p className="px-3 pt-2 pb-1 text-[0.68rem] font-semibold tracking-wide text-fg-3 uppercase">{header}</p>}
                <button id={item.id} type="button" role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(item)}
                  className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left', i === active ? 'bg-accent-soft text-fg' : 'text-fg-2')}>
                  <item.icon className="size-4 shrink-0 text-fg-3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                    {item.meta && <span className="block truncate text-xs text-fg-3">{item.meta}</span>}
                  </span>
                  {item.badge}
                  {i === active && <CornerDownLeft className="size-4 text-fg-3" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
