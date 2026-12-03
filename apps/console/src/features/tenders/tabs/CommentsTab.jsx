/** Comment thread with @mentions (stored as @[Name](userId); mentioned users are notified). */
import { useMemo, useRef, useState } from 'react';
import { AtSign, Send, Trash2 } from 'lucide-react';
import { useRealtimeEvent } from '../../../app/providers/RealtimeProvider.jsx';
import { useToast } from '../../../app/providers/ToastProvider.jsx';
import { useAuth } from '../../../app/providers/AuthProvider.jsx';
import { api } from '../../../shared/api/api.js';
import { useApi } from '../../../shared/hooks/index.js';
import { formatRelative } from '../../../shared/lib/format.js';
import { Avatar, Button, Card, CardHeader, EmptyState, IconButton, Textarea } from '../../../shared/ui/index.js';

function renderBody(body) {
  return body.split(/(@\[[^\]]+\]\(\d+\))/g).map((part, i) => {
    const m = part.match(/^@\[([^\]]+)\]\((\d+)\)$/);
    return m ? <span key={i} className="rounded bg-accent-soft px-1 font-medium text-accent-text">@{m[1]}</span> : <span key={i}>{part}</span>;
  });
}

export function CommentsTab({ tender: t }) {
  const toast = useToast();
  const { user } = useAuth();
  const comments = useApi(() => api.tenders.comments(t.id), [t.id]);
  const directory = useApi(() => api.users.directory(), []);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [mention, setMention] = useState(null);
  const ref = useRef(null);
  useRealtimeEvent('tender.comment', (e) => { if (String(e.tenderId) === String(t.id)) comments.reload(); });

  const suggestions = useMemo(() => {
    if (mention === null) return [];
    return (directory.data?.data ?? []).filter((u) => u.fullName.toLowerCase().includes(mention.toLowerCase())).slice(0, 6);
  }, [mention, directory.data]);

  const onChange = (e) => {
    const value = e.target.value;
    setBody(value);
    const upto = value.slice(0, e.target.selectionStart);
    const m = upto.match(/@([\w .-]{0,30})$/);
    setMention(m ? m[1] : null);
  };
  const pick = (u) => {
    const caret = ref.current.selectionStart;
    const before = body.slice(0, caret).replace(/@([\w .-]{0,30})$/, `@[${u.fullName}](${u.id}) `);
    setBody(before + body.slice(caret));
    setMention(null);
    ref.current.focus();
  };
  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api.tenders.addComment(t.id, body.trim());
      setBody('');
      comments.reload();
    } catch (err) { toast.error('Comment not saved', err); } finally { setBusy(false); }
  };

  return (
    <Card className="mx-auto max-w-3xl">
      <CardHeader title="Discussion" subtitle="Type @ to mention a colleague - they get an alert." />
      <ul className="divide-y divide-border">
        {!comments.data?.data.length && <EmptyState title="No comments yet" description="Ask a question or leave context for the next reviewer." />}
        {comments.data?.data.map((c) => (
          <li key={c.id} className="flex gap-3 px-4 py-3 sm:px-5">
            <Avatar name={c.author.name} />
            <div className="min-w-0 flex-1">
              <p className="text-sm"><span className="font-medium text-fg">{c.author.name}</span> <span className="text-xs text-fg-3">{formatRelative(c.createdAt)}{c.editedAt && ' · edited'}</span></p>
              <p className="mt-0.5 text-sm break-words whitespace-pre-wrap text-fg-2">{c.deleted ? <em className="text-fg-3">Comment deleted</em> : renderBody(c.body)}</p>
            </div>
            {!c.deleted && (c.mine || user?.role === 'Admin') && (
              <IconButton icon={Trash2} size="sm" label="Delete comment" onClick={async () => { await api.comments.remove(c.id); comments.reload(); }} />
            )}
          </li>
        ))}
      </ul>
      <div className="relative border-t border-border p-4 sm:p-5">
        {suggestions.length > 0 && (
          <ul className="absolute bottom-full left-5 z-10 mb-1 w-64 rounded-xl border border-border bg-surface p-1 shadow-pop" role="listbox">
            {suggestions.map((u) => (
              <li key={u.id}><button type="button" onClick={() => pick(u)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2">
                <Avatar name={u.fullName} size="sm" /><span className="truncate text-fg">{u.fullName}</span><span className="ml-auto text-xs text-fg-3">{u.role}</span>
              </button></li>
            ))}
          </ul>
        )}
        <Textarea ref={ref} rows={3} value={body} onChange={onChange} placeholder="Write a comment… use @ to mention" maxLength={4000}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }} aria-label="New comment" />
        <div className="mt-2 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 text-xs text-fg-3"><AtSign className="size-3.5" />mention · Ctrl+Enter to send</span>
          <Button size="sm" icon={Send} onClick={send} loading={busy} disabled={!body.trim()}>Comment</Button>
        </div>
      </div>
    </Card>
  );
}
