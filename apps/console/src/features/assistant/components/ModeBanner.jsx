/** One line that says whether the assistant can run, and whether AI (LiteLLM Gateway) is on. */
import { AlertTriangle, Cpu, Loader2, PackageX, ServerCrash, Sparkles } from 'lucide-react';
import { InlineAlert, Skeleton } from '../../../shared/ui/index.js';
import { useAssistant } from '../AssistantProvider.jsx';

const short = (model) => (model ?? '').replace(/^litellm_proxy\//, '');

export function ModeBanner() {
  const { status, statusProblem } = useAssistant();
  if (statusProblem) {
    return <InlineAlert tone="bad" icon={ServerCrash} title="Assistant status unavailable">{statusProblem.detail ?? statusProblem.title}</InlineAlert>;
  }
  if (!status) return <Skeleton className="h-11 w-full rounded-xl" />;

  switch (status.state) {
    case 'not_installed':
      return (
        <InlineAlert tone="warn" icon={PackageX} title="Assistant not installed">
          Run <code className="rounded bg-surface px-1">npm run assistant:setup</code> once in the <code className="rounded bg-surface px-1">prism</code> folder, then restart <code className="rounded bg-surface px-1">npm run dev</code>.
        </InlineAlert>
      );
    case 'disabled':
      return <InlineAlert tone="info" icon={PackageX} title="Assistant switched off">{status.error}</InlineAlert>;
    case 'starting':
    case 'stopped':
      return (
        <InlineAlert tone="info" icon={Loader2} title="Starting the assistant…">
          The first start loads the extraction engine and OCR models and can take up to a minute. This page checks again by itself.
        </InlineAlert>
      );
    case 'crashed':
      return <InlineAlert tone="bad" icon={ServerCrash} title="The assistant stopped">{status.error} PRISM restarts it automatically.</InlineAlert>;
    default:
      break;
  }

  const aiOn = status.mode === 'litellm' && status.aiMode === 'litellm';
  if (!aiOn) {
    return (
      <InlineAlert tone="info" icon={Cpu} title="Rules-only: AI is off">
        {status.mode === 'litellm' ? (status.aiModeReason ?? status.reason) : status.reason} Records come from the DGMarket engine rules, attachment reading and OCR; translation and CPV coding stay for review.
      </InlineAlert>
    );
  }
  const noKey = Array.isArray(status.gateway?.providersConfigured) && status.gateway.providersConfigured.length === 0;
  if (status.gateway?.state === 'crashed' || status.gateway?.state === 'not_installed') {
    return (
      <InlineAlert tone="warn" icon={AlertTriangle} title="LiteLLM Gateway is not running">
        AI calls fail until it is back, so records are produced by the rules and marked for review. See <code className="rounded bg-surface px-1">logs/assistant.log</code> in the storage folder.
      </InlineAlert>
    );
  }
  if (noKey) {
    return (
      <InlineAlert tone="warn" icon={AlertTriangle} title="LiteLLM Gateway has no provider key">
        Add <code className="rounded bg-surface px-1">GEMINI_API_KEY</code> (or OpenRouter / Anthropic) to <code className="rounded bg-surface px-1">services/ai-assistant/gateway/.env</code> and restart. Until then records are produced by the rules and marked review (<code className="rounded bg-surface px-1">llm_unavailable</code>).
      </InlineAlert>
    );
  }
  const fallbacks = status.fallbackModels?.length ?? 0;
  return (
    <InlineAlert tone="ok" icon={Sparkles} title={`AI via LiteLLM Gateway · ${short(status.model)}${fallbacks ? ` (+${fallbacks} fallback${fallbacks === 1 ? '' : 's'})` : ''}`}>
      Gateway providers: {status.gateway?.providersConfigured?.join(', ') || 'external gateway'}. AI values must be supported by the notice text, or the record goes to review.
    </InlineAlert>
  );
}
