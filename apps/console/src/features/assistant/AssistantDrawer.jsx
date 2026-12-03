/** "DGMarket AI Assistant" - opened from the topbar button, the command palette or the sidebar page. */
import { useNavigate } from 'react-router-dom';
import { Maximize2, MessagesSquare, TextCursorInput } from 'lucide-react';
import { Drawer, IconButton, Tabs } from '../../shared/ui/index.js';
import { useAssistant } from './AssistantProvider.jsx';
import { AssistantChat } from './components/AssistantChat.jsx';
import { FiveInputsForm } from './components/FiveInputsForm.jsx';
import { ModeBanner } from './components/ModeBanner.jsx';

export const ASSISTANT_TABS = [
  { value: 'inputs', label: 'Five inputs', icon: TextCursorInput },
  { value: 'chat', label: 'Chat', icon: MessagesSquare },
];

export function AssistantDrawer() {
  const a = useAssistant();
  const navigate = useNavigate();
  if (!a) return null;
  return (
    <Drawer open={a.open} onClose={() => a.setOpen(false)} width="max-w-3xl h-[92dvh] md:h-auto"
      title="DGMarket AI Assistant" subtitle="Five scraper inputs → validated 72-field DGMarket record"
      actions={<IconButton icon={Maximize2} label="Open full page" size="sm" onClick={() => { a.setOpen(false); navigate('/assistant'); }} />}>
      {/* chat: fixed-height column (the thread scrolls, the composer stays put); five inputs: normal page flow */}
      <div className={a.tab === 'chat' ? 'flex h-full min-h-0 flex-col gap-3' : 'space-y-3'}>
        <div className="shrink-0"><ModeBanner /></div>
        <Tabs tabs={ASSISTANT_TABS} value={a.tab} onChange={a.setTab} className="shrink-0" />
        <div className={a.tab === 'chat' ? 'min-h-[24rem] flex-1' : 'pb-2'}>
          {a.tab === 'chat' ? <AssistantChat compact /> : <FiveInputsForm />}
        </div>
      </div>
    </Drawer>
  );
}
