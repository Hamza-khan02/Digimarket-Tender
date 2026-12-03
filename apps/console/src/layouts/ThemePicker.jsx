import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { THEMES, useTheme } from '../app/providers/ThemeProvider.jsx';
import { cn } from '../shared/lib/format.js';
import { IconButton, Popover, SegmentedControl } from '../shared/ui/index.js';

export function ThemeSwatches({ value, onChange, size = 'md' }) {
  return (
    <div role="radiogroup" aria-label="Colour theme" className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      {THEMES.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={value === t.id} aria-label={t.label} title={t.label} onClick={() => onChange(t.id)}
          className={cn('group flex flex-col items-center gap-1 rounded-lg p-1 text-[0.68rem] text-fg-3 hover:bg-surface-2', value === t.id && 'text-fg')}>
          <span className={cn('relative flex overflow-hidden rounded-full ring-2 ring-offset-2 ring-offset-surface', value === t.id ? 'ring-accent' : 'ring-transparent',
            size === 'lg' ? 'size-10' : 'size-8')}>
            <span className="h-full w-1/2" style={{ background: t.swatch[0] }} />
            <span className="h-full w-1/2" style={{ background: t.swatch[1] }} />
            {value === t.id && <Check className="absolute inset-0 m-auto size-4 text-white drop-shadow" aria-hidden />}
          </span>
          <span className="max-w-full truncate">{t.label.replace('High contrast', 'Contrast')}</span>
        </button>
      ))}
    </div>
  );
}

export function ThemePicker() {
  const theme = useTheme();
  return (
    <Popover className="w-[min(22rem,calc(100vw-1.5rem))] p-4" trigger={({ toggle }) => <IconButton icon={Palette} label="Appearance" onClick={toggle} />}>
      <p className="mb-2 text-xs font-semibold tracking-wide text-fg-3 uppercase">Mode</p>
      <SegmentedControl label="Colour mode" value={theme.mode} onChange={(mode) => theme.update({ mode })} options={[
        { value: 'light', label: <span className="inline-flex items-center gap-1"><Sun className="size-3.5" />Light</span> },
        { value: 'dark', label: <span className="inline-flex items-center gap-1"><Moon className="size-3.5" />Dark</span> },
        { value: 'system', label: <span className="inline-flex items-center gap-1"><Monitor className="size-3.5" />System</span> },
      ]} />
      <p className="mt-4 mb-2 text-xs font-semibold tracking-wide text-fg-3 uppercase">Theme</p>
      <ThemeSwatches value={theme.theme} onChange={(id) => theme.update({ theme: id })} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl label="Density" value={theme.density} onChange={(density) => theme.update({ density })}
          options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        <SegmentedControl label="Text size" value={theme.textSize} onChange={(textSize) => theme.update({ textSize })}
          options={[{ value: 'S', label: 'A-' }, { value: 'M', label: 'A' }, { value: 'L', label: 'A+' }]} />
      </div>
    </Popover>
  );
}
