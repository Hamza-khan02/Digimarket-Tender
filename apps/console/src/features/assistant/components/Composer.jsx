/** Message box: Enter sends, Shift+Enter breaks a line; files by paperclip, drag-and-drop or paste. */
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Paperclip, Square } from 'lucide-react';
import { cn } from '../../../shared/lib/format.js';
import { acceptFile, describePaste, formatBytes, UPLOAD_EXTENSIONS } from '../lib/format.js';
import { AttachmentChip } from './AssistantMessage.jsx';

const MAX_FILES = 10;

export function Composer({ busy, disabled, maxUploadMb = 25, onSend, onStop, autoFocus }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const area = useRef(null);
  const picker = useRef(null);
  const paste = describePaste(text);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const addFiles = (list) => {
    const accepted = [];
    for (const file of Array.from(list)) {
      const problem = acceptFile(file, maxUploadMb);
      if (problem) setError(problem);
      else accepted.push(file);
    }
    if (accepted.length) {
      setFiles((current) => [...current, ...accepted].slice(0, MAX_FILES));
      setError(null);
    }
  };

  const canSend = !disabled && (text.trim() || files.length);
  const submit = () => {
    if (busy || !canSend) return;
    onSend(text, files);
    setText('');
    setFiles([]);
    setError(null);
  };

  return (
    <div data-testid="composer"
      className={cn('rounded-2xl border bg-surface px-3 pt-2.5 pb-2 shadow-card transition-colors', dragging ? 'border-accent' : 'border-border focus-within:border-border-strong')}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
      {(files.length > 0 || paste.pasted) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {files.map((file, i) => (
            <AttachmentChip key={`${file.name}-${i}`} name={file.name} size={file.size} onRemove={() => setFiles((f) => f.filter((_, j) => j !== i))} />
          ))}
          {paste.pasted && (
            <span className="text-xs text-fg-3" data-testid="paste-hint">Pasted {paste.kind} detected ({formatBytes(paste.pasted.length)}) — it will be sent as a notice.</span>
          )}
        </div>
      )}
      <textarea ref={area} value={text} autoFocus={autoFocus} rows={1} aria-label="Message" disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); }
        }}
        placeholder={disabled ? 'The assistant is not available right now' : 'Paste a notice page, scraper JSON or "notice_url: …" lines…'}
        className="max-h-[220px] w-full resize-none bg-transparent px-1.5 py-1 text-[15px] text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed" />
      <div className="mt-1 flex items-center gap-2">
        {error && <span className="min-w-0 truncate text-xs text-bad" role="alert">{error}</span>}
        <input ref={picker} type="file" accept={UPLOAD_EXTENSIONS.join(',')} multiple hidden data-testid="file-input"
          onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" onClick={() => picker.current?.click()} disabled={disabled || files.length >= MAX_FILES}
          className="ml-auto inline-flex size-9 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          aria-label="Attach a file" title="Attach HTML, JSON, PDF, Word/Excel, an image or a ZIP">
          <Paperclip className="size-[18px]" aria-hidden />
        </button>
        {busy ? (
          <button type="button" onClick={onStop} aria-label="Stop" title="Stop"
            className="inline-flex size-9 items-center justify-center rounded-full bg-fg text-bg transition-opacity hover:opacity-90">
            <Square className="size-4" fill="currentColor" aria-hidden />
          </button>
        ) : (
          <button type="button" onClick={submit} disabled={!canSend} aria-label="Send" title="Send (Enter)"
            className="inline-flex size-9 items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-30">
            <ArrowUp className="size-[18px]" strokeWidth={2.5} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
