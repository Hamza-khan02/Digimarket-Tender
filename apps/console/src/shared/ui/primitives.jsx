import { forwardRef, useId } from 'react';
import { Loader2 } from 'lucide-react';
import { cn, initials } from '../lib/format.js';

const BUTTON_VARIANTS = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover shadow-sm',
  secondary: 'bg-surface text-fg border border-border hover:bg-surface-2 shadow-sm',
  ghost: 'text-fg-2 hover:bg-surface-2 hover:text-fg',
  danger: 'bg-bad text-white hover:opacity-90 shadow-sm dark:text-[#1a0505]',
  subtle: 'bg-accent-soft text-accent-text hover:brightness-95',
};
const BUTTON_SIZES = { xs: 'h-7 px-2 text-xs gap-1', sm: 'h-8 px-3 text-sm gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-11 px-5 text-base gap-2' };

export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, icon: Icon, iconRight: IconRight, className, children, disabled, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-55 min-h-[2rem] touch-manipulation',
        BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
      {IconRight && <IconRight className="size-4" aria-hidden />}
    </button>
  );
});

export const IconButton = forwardRef(function IconButton({ icon: Icon, label, variant = 'ghost', size = 'md', className, badge, ...props }, ref) {
  const dims = { sm: 'size-8', md: 'size-10', lg: 'size-11' }[size];
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn('relative inline-flex items-center justify-center rounded-lg transition-colors disabled:opacity-50 touch-manipulation',
        BUTTON_VARIANTS[variant], dims, className)}
      {...props}
    >
      <Icon className={size === 'sm' ? 'size-4' : 'size-5'} aria-hidden />
      {badge ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-[1.15rem] rounded-full bg-bad px-1 text-[0.65rem] leading-[1.15rem] font-semibold text-white dark:text-[#1a0505]">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  );
});

export function Card({ className, children, as: Tag = 'section', ...props }) {
  return (
    <Tag className={cn('min-w-0 rounded-xl border border-border bg-surface shadow-card', className)} {...props}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, subtitle, actions, className, icon: Icon }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5', className)}>
      <div className="flex min-w-0 items-start gap-2.5">
        {Icon && <Icon className="mt-0.5 size-4.5 shrink-0 text-fg-3" aria-hidden />}
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-fg-3">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export const CardBody = ({ className, children }) => <div className={cn('p-4 sm:p-5', className)}>{children}</div>;

const TONES = {
  neutral: 'bg-surface-2 text-fg-2 ring-border',
  ok: 'bg-ok-soft text-ok ring-ok/20',
  warn: 'bg-warn-soft text-warn ring-warn/25',
  bad: 'bg-bad-soft text-bad ring-bad/20',
  info: 'bg-info-soft text-info ring-info/20',
  accent: 'bg-accent-soft text-accent-text ring-accent/20',
};

export function Badge({ tone = 'neutral', icon: Icon, spin, children, className, title }) {
  return (
    <span title={title} className={cn('inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', TONES[tone], className)}>
      {Icon && <Icon className={cn('size-3.5 shrink-0', spin && 'animate-spin')} aria-hidden />}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function Field({ label, hint, error, children, required, className, htmlFor }) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  return (
    <div className={cn('space-y-1.5', className)}>
      {label && (
        <label htmlFor={id} className="block text-sm font-medium text-fg-2">
          {label} {required && <span className="text-bad" aria-hidden>*</span>}
        </label>
      )}
      {typeof children === 'function' ? children(id) : children}
      {error ? <p className="text-xs text-bad" role="alert">{error}</p> : hint ? <p className="text-xs text-fg-3">{hint}</p> : null}
    </div>
  );
}

const control = 'w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg placeholder:text-fg-3 shadow-sm transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:bg-surface-2 disabled:opacity-70 aria-[invalid=true]:border-bad';

export const Input = forwardRef(function Input({ className, icon: Icon, ...props }, ref) {
  if (!Icon) return <input ref={ref} className={cn(control, 'h-10', className)} {...props} />;
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" aria-hidden />
      <input ref={ref} className={cn(control, 'h-10 pl-9', className)} {...props} />
    </div>
  );
});

export const Textarea = forwardRef(function Textarea({ className, rows = 4, ...props }, ref) {
  return <textarea ref={ref} rows={rows} className={cn(control, 'py-2 leading-relaxed', className)} {...props} />;
});

export const Select = forwardRef(function Select({ className, children, ...props }, ref) {
  return (
    <select ref={ref} className={cn(control, 'h-10 pr-8 appearance-none bg-[length:1rem] bg-[right_0.6rem_center] bg-no-repeat', className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      {...props}>
      {children}
    </select>
  );
});

export function Checkbox({ label, className, ...props }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-sm text-fg-2 select-none', className)}>
      <input type="checkbox" className="size-4 rounded border-border-strong accent-[var(--accent)]" {...props} />
      {label}
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled }) {
  return (
    <label className={cn('flex cursor-pointer items-start justify-between gap-4', disabled && 'cursor-not-allowed opacity-60')}>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-fg">{label}</span>
        {description && <span className="block text-xs text-fg-3">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn('relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors', checked ? 'bg-accent' : 'bg-surface-3')}>
        <span className={cn('inline-block size-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5.5' : 'translate-x-0.5')} />
      </button>
    </label>
  );
}

export function SegmentedControl({ value, onChange, options, size = 'sm', label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cn('rounded-md font-medium transition-colors', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
            value === o.value ? 'bg-surface text-fg shadow-sm' : 'text-fg-3 hover:text-fg')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Avatar({ name, size = 'md', className }) {
  const dims = { sm: 'size-6 text-[0.6rem]', md: 'size-8 text-xs', lg: 'size-10 text-sm' }[size];
  let hash = 0;
  for (const ch of name ?? '') hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-surface', dims, className)}
      style={{ background: `hsl(${hash} 45% 30%)` }}>
      {initials(name)}
    </span>
  );
}

export const Kbd = ({ children }) => (
  <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-sans text-[0.65rem] font-medium text-fg-3">{children}</kbd>
);

export function ProgressBar({ value, max = 100, tone = 'accent', label }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
      <div className={cn('h-full rounded-full transition-[width] duration-300', { accent: 'bg-accent', ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad' }[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export const Spinner = ({ className }) => <Loader2 className={cn('size-5 animate-spin text-fg-3', className)} aria-label="Loading" />;
