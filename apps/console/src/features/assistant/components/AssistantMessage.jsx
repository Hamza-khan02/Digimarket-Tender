/** One chat message: the user's bubble, or the assistant's reply with results, batches and question chips. */
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AlertCircle, Bot, FileArchive, FileCode2, FileImage, FileJson, FileSpreadsheet, FileText, Info, Loader2, Paperclip } from 'lucide-react';
import { cn } from '../../../shared/lib/format.js';
import { formatBytes } from '../lib/format.js';
import { BatchCard } from './BatchCard.jsx';
import { ResultCard } from './ResultCard.jsx';

export function AttachmentChip({ name, size, kind, onRemove }) {
  const lower = (name ?? '').toLowerCase();
  const Icon = /\.jsonl?$/.test(lower) || kind === 'batch' || kind === 'record' || lower === 'pasted json' ? FileJson
    : /\.html?$/.test(lower) || lower === 'pasted html' ? FileCode2
      : /\.zip$/.test(lower) ? FileArchive
        : /\.(pdf|docx?|txt)$/.test(lower) ? FileText
          : /\.(xlsx?|csv)$/.test(lower) ? FileSpreadsheet
            : /\.(png|jpe?g|tiff?)$/.test(lower) ? FileImage : Paperclip;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-2 py-1 text-xs text-fg-2">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{name}</span>
      {size !== undefined && <span className="shrink-0 text-fg-3">{formatBytes(size)}</span>}
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="ml-0.5 rounded px-1 text-fg-3 hover:bg-surface-3 hover:text-fg">×</button>}
    </span>
  );
}

function Stage({ label }) {
  return (
    <div className="mt-2 inline-flex items-center gap-2 text-sm text-fg-2" data-testid="stage-indicator" role="status">
      <Loader2 className="size-3.5 animate-spin" aria-hidden /> {label}
    </div>
  );
}

function QuestionChips({ question, onAnswer, disabled }) {
  const fields = question.fields ?? (question.field ? [question.field] : []);
  return (
    <div className="mt-3" data-testid="question">
      {question.options?.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {question.options.map((option) => (
            <button key={option.value} type="button" disabled={disabled} onClick={() => onAnswer(option.value)} title={option.value}
              className="min-h-8 rounded-full border border-border bg-surface-2 px-3 py-1 text-xs text-fg transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-50">
              {option.label}
            </button>
          ))}
        </div>
      )}
      {fields.includes('notice_url') && (
        <p className="mt-2 text-xs text-fg-3">Paste the notice URL in the message box{question.options?.length ? ' (you can add the source in the same message)' : ''}.</p>
      )}
    </div>
  );
}

export function AssistantMessage({ message, isLast, busy, onAnswer }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end" data-testid="user-message">
        <div className="max-w-[88%] rounded-2xl rounded-br-md bg-accent-soft px-4 py-3 text-fg">
          {message.content && <div className="text-[15px] break-words whitespace-pre-wrap">{message.content}</div>}
          {message.attachments?.length > 0 && (
            <div className={cn('flex flex-wrap gap-1.5', message.content && 'mt-2')}>
              {message.attachments.map((a) => <AttachmentChip key={a.id} name={a.filename} size={a.size} kind={a.kind} />)}
            </div>
          )}
        </div>
      </div>
    );
  }
  const stage = message.stages?.[message.stages.length - 1];
  const waiting = message.streaming && !message.content && !message.results.length;
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface px-4 py-3.5 sm:px-5" data-testid="assistant-message">
      <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-fg"><Bot className="size-4 text-accent-text" aria-hidden /> DGMarket AI</div>
      {message.notices?.map((notice, i) => (
        <p key={`${i}-${notice}`} className="mb-2 flex items-start gap-1.5 text-xs text-fg-3"><Info className="mt-px size-3 shrink-0" aria-hidden /> {notice}</p>
      ))}
      {message.content && (
        <div className={cn('ai-md text-[15px] text-fg-2', message.streaming && 'ai-caret')}>
          {/* react-markdown never renders raw HTML: replies cannot inject markup */}
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
      )}
      {waiting && <Stage label={stage?.label || 'Thinking…'} />}
      {message.streaming && message.content && stage?.label && !message.results.length && <Stage label={stage.label} />}
      {message.results.map((result) => <ResultCard key={result.result_id} result={result} />)}
      {message.batches.map((batch) => <BatchCard key={batch.id} batch={batch} />)}
      {message.question && isLast && <QuestionChips question={message.question} onAnswer={onAnswer} disabled={busy} />}
      {message.error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {message.error}</p>
      )}
      {message.stopped && <p className="mt-2 text-xs text-fg-3">Stopped. Processing may still finish in the background — reopen the chat to see it.</p>}
    </div>
  );
}
