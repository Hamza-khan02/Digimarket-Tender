import { AlertOctagon, Inbox, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { cn } from '../lib/format.js';
import { Button } from './primitives.jsx';

export function Skeleton({ className }) {
  return (
    <div className={cn('relative overflow-hidden rounded-md bg-surface-2', className)} aria-hidden>
      <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/40 to-transparent animate-[shimmer_1.4s_infinite] dark:via-white/5" />
    </div>
  );
}

export function SkeletonRows({ rows = 6, columns = 5 }) {
  return (
    <div className="space-y-3 p-4" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-3">
          {Array.from({ length: columns }, (__, c) => <Skeleton key={c} className={cn('h-5', c === 1 ? 'flex-[3]' : 'flex-1')} />)}
        </div>
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 4, className }) {
  return (
    <div className={cn('grid gap-4', className)} role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-xl border border-border bg-surface p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-3 h-7 w-20" />
          <Skeleton className="mt-3 h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 rounded-2xl bg-surface-2 p-3 text-fg-3"><Icon className="size-6" aria-hidden /></div>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-fg-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ problem, onRetry, className, compact = false }) {
  const offline = problem?.code === 'NETWORK';
  const forbidden = problem?.status === 403;
  const Icon = offline ? WifiOff : forbidden ? ShieldAlert : AlertOctagon;
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center text-center', compact ? 'p-4' : 'px-6 py-12', className)}>
      <div className="mb-3 rounded-2xl bg-bad-soft p-3 text-bad"><Icon className="size-6" aria-hidden /></div>
      <h3 className="text-sm font-semibold text-fg">{forbidden ? 'Access denied' : offline ? 'Cannot reach PRISM' : problem?.title ?? 'Something went wrong'}</h3>
      <p className="mt-1 max-w-md text-sm text-fg-3">{problem?.detail ?? 'An unexpected error occurred.'}</p>
      {problem?.requestId && <p className="mt-2 font-mono text-[0.7rem] text-fg-3">Request ID: {problem.requestId}</p>}
      {onRetry && !forbidden && <Button className="mt-4" variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function InlineAlert({ tone = 'info', title, children, icon: Icon, action, className }) {
  const tones = { info: 'border-info/25 bg-info-soft text-info', warn: 'border-warn/30 bg-warn-soft text-warn', bad: 'border-bad/25 bg-bad-soft text-bad', ok: 'border-ok/25 bg-ok-soft text-ok' };
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cn('flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 text-sm', tones[tone], className)}>
      {Icon && <Icon className="mt-0.5 size-4.5 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-fg-2 [&_strong]:text-fg">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function PageLoader() {
  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8" role="status" aria-label="Loading page">
      <Skeleton className="h-7 w-56" />
      <SkeletonCards count={4} className="grid-cols-2 lg:grid-cols-4" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}
