import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../lib/format.js';
import { useDismiss } from '../hooks/index.js';
import { Button, IconButton, Textarea } from './primitives.jsx';

function useFocusTrap(open, ref) {
  useEffect(() => {
    if (!open || !ref.current) return undefined;
    const previous = document.activeElement;
    const focusables = () => [...ref.current.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')];
    (focusables()[0] ?? ref.current).focus?.();
    const onKey = (e) => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, ref]);
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }) {
  const ref = useRef(null);
  useFocusTrap(open, ref);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const width = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px] animate-[fade-in_150ms_ease-out]" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="modal-title" tabIndex={-1}
        className={cn('relative flex max-h-[92dvh] w-full flex-col rounded-t-2xl border border-border bg-surface shadow-pop sm:rounded-2xl animate-[pop-in_160ms_ease-out]', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <h2 id="modal-title" className="text-base font-semibold text-fg">{title}</h2>
            {description && <p className="mt-1 text-sm text-fg-3">{description}</p>}
          </div>
          <IconButton icon={X} label="Close" size="sm" onClick={onClose} />
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3 safe-bottom">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Side drawer on desktop, bottom sheet on phones (quick view, filters, editors). */
export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-xl', actions }) {
  const ref = useRef(null);
  useFocusTrap(open, ref);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-slate-950/40 animate-[fade-in_150ms_ease-out]" onClick={onClose} aria-hidden />
      <aside ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={cn('absolute flex flex-col border-border bg-surface shadow-pop',
          'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-2xl border-t animate-[slide-in-up_200ms_ease-out]',
          'md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:w-full md:rounded-none md:border-t-0 md:border-l md:animate-[slide-in-right_200ms_ease-out]', width)}>
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-surface-3 md:hidden" aria-hidden />
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-fg">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-sm text-fg-3">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-1">
            {actions}
            <IconButton icon={X} label="Close" size="sm" onClick={onClose} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3 safe-bottom">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

/**
 * Confirmation dialog. `requireReason` turns it into a "reason" prompt (reject, bulk reject).
 * `confirm` may return a promise; the dialog stays open while it runs.
 */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = 'Confirm', tone = 'primary',
  requireReason = false, reasonLabel = 'Reason', children }) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  const submit = async () => {
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={busy ? undefined : onClose} title={title} description={description} size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={tone} onClick={submit} loading={busy} disabled={requireReason && reason.trim().length < 3}>{confirmLabel}</Button>
        </>
      )}>
      {children}
      {requireReason && (
        <label className="mt-2 block text-sm font-medium text-fg-2">
          {reasonLabel}
          <Textarea className="mt-1.5" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
        </label>
      )}
    </Modal>
  );
}

export function Popover({ trigger, children, align = 'right', className, open: controlled, onOpenChange }) {
  const [internal, setInternal] = useState(false);
  const open = controlled ?? internal;
  const setOpen = useCallback((v) => (onOpenChange ? onOpenChange(v) : setInternal(v)), [onOpenChange]);
  const ref = useRef(null);
  useDismiss(ref, () => setOpen(false), open);
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen(!open), close: () => setOpen(false) })}
      {open && (
        <div className={cn('absolute z-30 mt-2 rounded-xl border border-border bg-surface shadow-pop animate-[pop-in_120ms_ease-out]',
          align === 'right' ? 'right-0' : 'left-0', className)}>
          {typeof children === 'function' ? children({ close: () => setOpen(false) }) : children}
        </div>
      )}
    </div>
  );
}

export function Menu({ trigger, items, align = 'right' }) {
  return (
    <Popover align={align} trigger={trigger} className="min-w-48 p-1">
      {({ close }) => items.filter(Boolean).map((item, i) => (item === 'divider' ? (
        <div key={`d${i}`} className="my-1 border-t border-border" />
      ) : (
        <button key={item.label} type="button" disabled={item.disabled}
          onClick={() => { close(); item.onClick?.(); }}
          className={cn('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors disabled:opacity-50',
            item.danger ? 'text-bad hover:bg-bad-soft' : 'text-fg-2 hover:bg-surface-2 hover:text-fg')}>
          {item.icon && <item.icon className="size-4" aria-hidden />}
          {item.label}
        </button>
      )))}
    </Popover>
  );
}
