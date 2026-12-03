import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { messageOf } from '../../shared/api/http.js';
import { cn } from '../../shared/lib/format.js';

const ToastContext = createContext(null);
const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };
const TONES = { success: 'text-ok', error: 'text-bad', warning: 'text-warn', info: 'text-info' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((type, title, message, { duration = type === 'error' ? 8000 : 4500, action } = {}) => {
    const id = crypto.randomUUID();
    setToasts((t) => [...t.slice(-4), { id, type, title, message, action }]);
    if (duration) setTimeout(() => dismiss(id), duration);
    return id;
  }, [dismiss]);

  const toast = useMemo(() => ({
    success: (title, message, opts) => push('success', title, message, opts),
    info: (title, message, opts) => push('info', title, message, opts),
    warning: (title, message, opts) => push('warning', title, message, opts),
    error: (title, errorOrMessage, opts) => push('error', title, typeof errorOrMessage === 'string' ? errorOrMessage : messageOf(errorOrMessage), opts),
    dismiss,
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div aria-live="polite" aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:items-end">
        {toasts.map((t) => {
          const Icon = ICONS[t.type];
          return (
            <div key={t.id} role={t.type === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-pop animate-[pop-in_160ms_ease-out]">
              <Icon className={cn('mt-0.5 size-5 shrink-0', TONES[t.type])} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-fg">{t.title}</p>
                {t.message && <p className="mt-0.5 text-sm break-words text-fg-3">{t.message}</p>}
                {t.action && (
                  <button type="button" className="mt-1.5 text-sm font-medium text-accent-text hover:underline" onClick={() => { t.action.onClick(); dismiss(t.id); }}>
                    {t.action.label}
                  </button>
                )}
              </div>
              <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="rounded p-0.5 text-fg-3 hover:text-fg"><X className="size-4" /></button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
