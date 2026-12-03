/** The conversation: welcome tips or messages, pinned to the bottom while an answer streams. */
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, FileCode2, FileJson, Link2 } from 'lucide-react';
import { cn } from '../../../shared/lib/format.js';
import { Spinner } from '../../../shared/ui/index.js';
import { useAssistant } from '../AssistantProvider.jsx';
import { AssistantMessage } from './AssistantMessage.jsx';
import { Composer } from './Composer.jsx';

const TIPS = [
  { icon: FileCode2, title: 'Paste or attach a notice', text: 'HTML or page text from any portal, or a PDF / Word / scanned image of the notice (read with OCR).' },
  { icon: FileJson, title: 'Attach JSON, a ZIP or input files', text: 'A scraper JSON (one record or a batch), a ZIP with the notice and its PDFs, or files named notice_text, notice_url, script_name, crawled_at.' },
  { icon: Link2, title: 'Type any input yourself', text: 'One per line: notice_url: https://…, script_name: in_ireps_spn, crawled_at: 2026-01-30 10:30, notice_text: …' },
];

function Welcome({ compact }) {
  return (
    <div className={cn('mx-auto max-w-2xl text-center', compact ? 'mt-2' : 'mt-6 sm:mt-12')} data-testid="welcome">
      <h3 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">What tender should I extract?</h3>
      <p className="mt-2 text-sm text-fg-3">I turn the five scraper inputs into DGMarket&apos;s complete, schema-validated 72-field JSON.</p>
      <div className={cn('mt-6 grid gap-3 text-left', !compact && 'sm:grid-cols-3')}>
        {TIPS.map((tip) => (
          <div key={tip.title} className="rounded-xl border border-border bg-surface p-4">
            <tip.icon className="size-[18px] text-accent-text" aria-hidden />
            <div className="mt-2 text-sm font-medium text-fg">{tip.title}</div>
            <div className="mt-1 text-xs leading-relaxed text-fg-3">{tip.text}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AssistantChat({ compact = false }) {
  const a = useAssistant();
  const scroller = useRef(null);
  const [atBottom, setAtBottom] = useState(true);
  const ready = a.status?.state === 'ready';

  useEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [a.messages, atBottom]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-3"
        onScroll={(e) => { const el = e.currentTarget; setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80); }}>
        {a.loadingChat && !a.messages.length ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-fg-3"><Spinner className="size-4" /> Loading chat…</div>
        ) : a.messages.length === 0 ? (
          <Welcome compact={compact} />
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {a.messages.map((m, i) => (
              <AssistantMessage key={m.id} message={m} isLast={i === a.messages.length - 1} busy={a.busy} onAnswer={a.answer} />
            ))}
          </div>
        )}
      </div>
      {!atBottom && a.messages.length > 0 && (
        <div className="relative">
          <button type="button" aria-label="Scroll to the latest message" onClick={() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; setAtBottom(true); }}
            className="absolute -top-12 left-1/2 inline-flex size-9 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-surface text-fg-2 shadow-pop hover:text-fg">
            <ArrowDown className="size-4" aria-hidden />
          </button>
        </div>
      )}
      <div className="mx-auto w-full max-w-3xl pt-2">
        <Composer busy={a.busy} disabled={!ready} maxUploadMb={a.status?.maxUploadMb ?? 25} onSend={a.send} onStop={a.stop} autoFocus={!compact} />
        <p className="mt-1.5 text-center text-[11px] text-fg-3">Results are checked against the DGMarket schema. Review AI-filled (AI) and attachment (DOC) values before use.</p>
      </div>
    </div>
  );
}
