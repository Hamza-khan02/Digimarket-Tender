/**
 * Notification center: live alerts (SSE), who is on which page right now (presence),
 * and the pages open in your other browser tabs plus your recent pages.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppWindow, Bell, CheckCheck, Eye, History, Pencil, Users } from 'lucide-react';
import { useAuth } from '../app/providers/AuthProvider.jsx';
import { useRealtime, useRealtimeEvent } from '../app/providers/RealtimeProvider.jsx';
import { useToast } from '../app/providers/ToastProvider.jsx';
import { api } from '../shared/api/api.js';
import { useLocalStorage } from '../shared/hooks/index.js';
import { cn, formatRelative } from '../shared/lib/format.js';
import { Avatar, Badge, EmptyState, IconButton, Popover, Tabs } from '../shared/ui/index.js';

const SEVERITY_DOT = { info: 'bg-info', success: 'bg-ok', warning: 'bg-warn', error: 'bg-bad' };

export function NotificationCenter() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { presence, otherTabs, connected, tabId } = useRealtime();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('alerts');
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [recent] = useLocalStorage('prism.recentPages', []);

  const load = useCallback(() => api.notifications.list({ limit: 30 }).then((r) => { setItems(r.data); setUnread(r.meta.unread); }).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!connected) { const id = setInterval(load, 60_000); return () => clearInterval(id); } return undefined; }, [connected, load]);

  useRealtimeEvent('notification', (n) => {
    setItems((list) => [n, ...list].slice(0, 50));
    setUnread((u) => u + 1);
    const kind = n.severity === 'error' ? 'error' : n.severity === 'warning' ? 'warning' : n.severity === 'success' ? 'success' : 'info';
    toast[kind](n.title, n.message ?? undefined, n.link ? { action: { label: 'Open', onClick: () => navigate(n.link) } } : undefined);
  });

  const markAll = async () => {
    await api.notifications.read({ all: true });
    setItems((list) => list.map((n) => ({ ...n, isRead: true })));
    setUnread(0);
  };
  const openItem = async (n, close) => {
    if (!n.isRead) {
      api.notifications.read({ ids: [n.id] }).catch(() => {});
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
    }
    if (n.link) { close(); navigate(n.link); }
  };

  const others = presence.filter((p) => !(p.userId === user?.id && p.tabId === tabId));
  const byUser = Object.values(others.reduce((acc, p) => {
    (acc[p.userId] ??= { userId: p.userId, name: p.name, role: p.role, pages: [] }).pages.push(p);
    return acc;
  }, {}));

  return (
    <Popover open={open} onOpenChange={setOpen} className="w-[min(26rem,calc(100vw-1.5rem))] -right-12 sm:right-0"
      trigger={({ toggle }) => <IconButton icon={Bell} label={`Notifications${unread ? `, ${unread} unread` : ''}`} badge={unread} onClick={toggle} />}>
      {({ close }) => (
        <div className="flex max-h-[min(34rem,80dvh)] flex-col">
          <div className="flex items-center justify-between px-4 pt-3">
            <p className="text-sm font-semibold text-fg">Notification center</p>
            <span className={cn('inline-flex items-center gap-1.5 text-xs', connected ? 'text-ok' : 'text-fg-3')}>
              <span className={cn('size-1.5 rounded-full', connected ? 'bg-ok' : 'bg-fg-3')} aria-hidden />{connected ? 'Live' : 'Reconnecting…'}
            </span>
          </div>
          <Tabs className="px-2" value={tab} onChange={setTab} tabs={[
            { value: 'alerts', label: 'Alerts', icon: Bell, count: unread || undefined },
            { value: 'active', label: 'Active now', icon: Users, count: byUser.length || undefined },
            { value: 'tabs', label: 'My pages', icon: AppWindow, count: otherTabs.length || undefined },
          ]} />
          <div className="flex-1 overflow-y-auto">
            {tab === 'alerts' && (
              items.length ? (
                <>
                  <div className="flex justify-end px-3 pt-2">
                    <button type="button" onClick={markAll} disabled={!unread} className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline disabled:opacity-40">
                      <CheckCheck className="size-3.5" /> Mark all read
                    </button>
                  </div>
                  <ul className="divide-y divide-border">
                    {items.map((n) => (
                      <li key={n.id}>
                        <button type="button" onClick={() => openItem(n, close)} className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-surface-2', !n.isRead && 'bg-accent-soft/40')}>
                          <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', SEVERITY_DOT[n.severity] ?? 'bg-info', n.isRead && 'opacity-30')} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-fg">{n.title}</span>
                            {n.message && <span className="mt-0.5 line-clamp-2 block text-xs text-fg-3">{n.message}</span>}
                            <span className="mt-1 block text-[0.7rem] text-fg-3">{formatRelative(n.createdAt)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : <EmptyState icon={Bell} title="You're all caught up" description="Run results, assignments, mentions and deadline alerts appear here." />
            )}

            {tab === 'active' && (
              byUser.length ? (
                <ul className="divide-y divide-border">
                  {byUser.map((u) => (
                    <li key={u.userId} className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={u.name} size="sm" />
                        <p className="text-sm font-medium text-fg">{u.name}{u.userId === user?.id && <span className="text-fg-3"> (you, other tab)</span>}</p>
                        <Badge className="ml-auto">{u.role}</Badge>
                      </div>
                      <ul className="mt-2 space-y-1 pl-8">
                        {u.pages.map((p) => (
                          <li key={p.key}>
                            <button type="button" onClick={() => { close(); navigate(p.path); }} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-fg-2 hover:bg-surface-2">
                              {p.editing ? <Pencil className="size-3.5 text-warn" aria-label="editing" /> : <Eye className="size-3.5 text-fg-3" aria-label="viewing" />}
                              <span className="flex-1 truncate">{p.title}</span>
                              <span className="shrink-0 text-fg-3">since {formatRelative(p.since)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState icon={Users} title="Nobody else is online" description="Colleagues and the page each one has open appear here in real time." />
            )}

            {tab === 'tabs' && (
              <div className="py-2">
                <p className="px-4 pt-1 pb-1.5 text-[0.7rem] font-semibold tracking-wide text-fg-3 uppercase">Open in your other tabs</p>
                {otherTabs.length ? (
                  <ul>
                    {otherTabs.map((t) => (
                      <li key={t.tabId}>
                        <button type="button" onClick={() => { close(); navigate(t.path); }} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-fg-2 hover:bg-surface-2">
                          <AppWindow className="size-4 text-fg-3" /><span className="flex-1 truncate">{t.title}</span><span className="text-xs text-fg-3">open here</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="px-4 py-2 text-xs text-fg-3">No other PRISM tabs are open in this browser.</p>}
                <p className="px-4 pt-3 pb-1.5 text-[0.7rem] font-semibold tracking-wide text-fg-3 uppercase">Recently visited</p>
                <ul>
                  {recent.slice(0, 8).map((p) => (
                    <li key={p.path}>
                      <button type="button" onClick={() => { close(); navigate(p.path); }} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-fg-2 hover:bg-surface-2">
                        <History className="size-4 text-fg-3" /><span className="flex-1 truncate">{p.title}</span><span className="text-xs text-fg-3">{formatRelative(p.at)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Popover>
  );
}
