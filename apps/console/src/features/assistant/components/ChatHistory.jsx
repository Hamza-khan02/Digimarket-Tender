/** My assistant chats, grouped by date, with new / rename / delete. */
import { useState } from 'react';
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { cn } from '../../../shared/lib/format.js';
import { Button, ConfirmDialog, IconButton } from '../../../shared/ui/index.js';
import { useAssistant } from '../AssistantProvider.jsx';
import { displayTitle, groupChats } from '../lib/format.js';

export function ChatHistory({ onPicked }) {
  const a = useAssistant();
  const toast = useToast();
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState(null);
  const groups = groupChats(a.chats);

  const saveRename = async (id) => {
    const title = draft.trim();
    setEditing(null);
    if (!title) return;
    try {
      await a.renameChat(id, title);
    } catch (err) {
      toast.error('Rename failed', err);
    }
  };

  return (
    <nav aria-label="Assistant chats" className="flex h-full min-h-0 flex-col">
      <Button variant="secondary" size="sm" icon={Plus} className="w-full" disabled={a.busy} onClick={() => { a.newChat(); onPicked?.(); }}>New chat</Button>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 && <p className="px-1 py-4 text-xs text-fg-3">Your chats appear here. They are private to you.</p>}
        {groups.map((group) => (
          <div key={group.label} className="mb-3">
            <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">{group.label}</p>
            <ul className="space-y-0.5">
              {group.chats.map((chat) => {
                const active = chat.id === a.activeId;
                return (
                  <li key={chat.id} className={cn('group flex items-center gap-1 rounded-lg pr-1', active ? 'bg-accent-soft' : 'hover:bg-surface-2')}>
                    {editing === chat.id ? (
                      <form className="flex min-w-0 flex-1 items-center gap-1 p-1" onSubmit={(e) => { e.preventDefault(); void saveRename(chat.id); }}>
                        <input autoFocus value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} aria-label="Chat title"
                          onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-sm text-fg focus:border-accent focus:outline-none" />
                        <IconButton icon={Check} label="Save title" size="sm" type="submit" />
                        <IconButton icon={X} label="Cancel" size="sm" onClick={() => setEditing(null)} />
                      </form>
                    ) : (
                      <>
                        <button type="button" disabled={a.busy} onClick={() => { a.selectChat(chat.id); onPicked?.(); }} aria-current={active ? 'true' : undefined}
                          className={cn('flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm disabled:cursor-not-allowed', active ? 'font-medium text-fg' : 'text-fg-2')}>
                          <MessageSquare className="size-3.5 shrink-0 text-fg-3" aria-hidden />
                          <span className={cn('truncate', (!chat.title || chat.title === 'New chat') && 'italic text-fg-3')}>{displayTitle(chat.title)}</span>
                        </button>
                        <span className={cn('flex shrink-0 gap-0.5', !active && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100')}>
                          <IconButton icon={Pencil} label="Rename chat" size="sm" onClick={() => { setEditing(chat.id); setDraft(chat.title === 'New chat' ? '' : chat.title); }} />
                          <IconButton icon={Trash2} label="Delete chat" size="sm" disabled={a.busy} onClick={() => setDeleting(chat)} />
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} tone="danger" confirmLabel="Delete chat"
        title="Delete this chat?" description={`"${displayTitle(deleting?.title)}" and its messages are removed. Downloaded files are not affected.`}
        onConfirm={async () => {
          try {
            await a.deleteChat(deleting.id);
          } catch (err) {
            toast.error('Delete failed', err);
          }
        }} />
    </nav>
  );
}
