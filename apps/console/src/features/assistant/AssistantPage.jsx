/** Full-page DGMarket AI Assistant (/assistant): chat history beside the five-inputs form and the chat. */
import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { cn } from '../../shared/lib/format.js';
import { Button, Card, PageHeader, Tabs } from '../../shared/ui/index.js';
import { ASSISTANT_TABS } from './AssistantDrawer.jsx';
import { useAssistant } from './AssistantProvider.jsx';
import { AssistantChat } from './components/AssistantChat.jsx';
import { ChatHistory } from './components/ChatHistory.jsx';
import { FiveInputsForm } from './components/FiveInputsForm.jsx';
import { ModeBanner } from './components/ModeBanner.jsx';

export function AssistantPage() {
  usePage({ title: 'AI Assistant' });
  const a = useAssistant();
  const [historyOpen, setHistoryOpen] = useState(false);
  const { markUsed } = a;
  useEffect(() => markUsed(), [markUsed]);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHeader eyebrow="Operate" title="DGMarket AI Assistant"
        description="Give the five scraper inputs - notice_text, notice_url, attachments, script_name, crawled_at - and get DGMarket's schema-validated 72-field record. Your chats are private to you."
        actions={a.tab === 'chat' && <Button variant="secondary" size="sm" icon={History} className="lg:hidden" onClick={() => setHistoryOpen((o) => !o)}>{historyOpen ? 'Hide chats' : 'Chats'}</Button>} />
      <ModeBanner />
      <div className="grid min-h-0 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        {a.tab === 'chat' && (
          <Card className={cn('p-3 lg:block lg:h-[calc(100dvh-16rem)]', historyOpen ? 'block max-h-80' : 'hidden')}>
            <ChatHistory onPicked={() => setHistoryOpen(false)} />
          </Card>
        )}
        <Card className={cn('flex min-w-0 flex-col p-3 sm:p-4', a.tab === 'chat' ? 'h-[calc(100dvh-16rem)] min-h-[30rem]' : 'lg:col-span-2')}>
          <Tabs tabs={ASSISTANT_TABS} value={a.tab} onChange={a.setTab} className="mb-3 shrink-0" />
          <div className={cn('min-h-0', a.tab === 'chat' && 'flex-1')}>
            {a.tab === 'chat' ? <AssistantChat /> : <FiveInputsForm />}
          </div>
        </Card>
      </div>
    </div>
  );
}
