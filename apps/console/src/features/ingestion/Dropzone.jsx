import { useRef, useState } from 'react';
import { FileArchive, FileJson, FileSpreadsheet, FileText, UploadCloud, X } from 'lucide-react';
import { cn, formatBytes } from '../../shared/lib/format.js';
import { ProgressBar } from '../../shared/ui/index.js';

const ICONS = { json: FileJson, pdf: FileText, zip: FileArchive, xls: FileSpreadsheet, xlsx: FileSpreadsheet };
export const extensionOf = (name) => name.split('.').pop()?.toLowerCase() ?? '';

/** Drag & drop + browse, with client-side type/size checks (the server re-checks magic bytes). */
export function Dropzone({ accept, maxMb, files, onFiles, onRemove, progress = {}, disabled, hint }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const [rejected, setRejected] = useState([]);
  const take = (list) => {
    const ok = [];
    const bad = [];
    for (const file of list) {
      const ext = extensionOf(file.name);
      const limit = typeof maxMb === 'function' ? maxMb(ext) : maxMb;
      if (!accept.includes(ext)) bad.push(`${file.name}: .${ext} is not accepted here`);
      else if (file.size > limit * 1024 * 1024) bad.push(`${file.name}: larger than ${limit} MB`);
      else if (file.size === 0) bad.push(`${file.name}: the file is empty`);
      else ok.push(file);
    }
    setRejected(bad);
    if (ok.length) onFiles(ok);
  };
  return (
    <div>
      <div
        role="button" tabIndex={0} aria-disabled={disabled} aria-label="Choose files to upload"
        onClick={() => !disabled && input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !disabled && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) take([...e.dataTransfer.files]); }}
        className={cn('flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors',
          over ? 'border-accent bg-accent-soft/60' : 'border-border-strong bg-surface hover:border-accent hover:bg-surface-2/50', disabled && 'cursor-not-allowed opacity-60')}>
        <div className="rounded-2xl bg-accent-soft p-3 text-accent-text"><UploadCloud className="size-7" aria-hidden /></div>
        <p className="mt-3 text-sm font-semibold text-fg">Drop files here or <span className="text-accent-text underline">browse</span></p>
        <p className="mt-1 text-xs text-fg-3">{hint}</p>
        <input ref={input} type="file" multiple className="hidden" accept={accept.map((a) => `.${a}`).join(',')} onChange={(e) => { take([...e.target.files]); e.target.value = ''; }} />
      </div>
      {rejected.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-bad" role="alert">{rejected.map((r) => <li key={r}>{r}</li>)}</ul>}
      {files.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-surface">
          {files.map((file) => {
            const Icon = ICONS[extensionOf(file.name)] ?? FileText;
            const pct = progress[file.name];
            return (
              <li key={file.name + file.size} className="flex items-center gap-3 px-3 py-2.5">
                <Icon className="size-5 shrink-0 text-fg-3" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fg">{file.name}</p>
                  {pct !== undefined ? <div className="mt-1.5"><ProgressBar value={pct} label={`Uploading ${file.name}`} /></div> : <p className="text-xs text-fg-3">{formatBytes(file.size)}</p>}
                </div>
                {pct === undefined && onRemove && (
                  <button type="button" onClick={() => onRemove(file)} aria-label={`Remove ${file.name}`} className="rounded p-1 text-fg-3 hover:text-fg"><X className="size-4" /></button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
