/**
 * Real-time channel: one Server-Sent Events stream per tab (alerts, run progress, presence),
 * a presence heartbeat reporting the current page, and cross-tab awareness through
 * BroadcastChannel ("My open pages"). Falls back gracefully when the stream drops.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../../shared/api/api.js';
import { refreshSession } from '../../shared/api/http.js';
import { useAuth } from './AuthProvider.jsx';
import { usePageMeta } from './PageMetaProvider.jsx';

const RealtimeContext = createContext(null);
const TAB_ID = (() => {
  try {
    const existing = sessionStorage.getItem('prism.tabId');
    if (existing) return existing;
    const id = crypto.randomUUID().slice(0, 12);
    sessionStorage.setItem('prism.tabId', id);
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 14);
  }
})();
const HEARTBEAT_MS = 20_000;
const ACTIVE_WINDOW_MS = 5 * 60_000;

export function RealtimeProvider({ children }) {
  const { status, restrictions } = useAuth();
  // a session limited to "choose a new password" / "set up 2FA" may not open the event stream
  const live = status === 'authenticated' && !restrictions?.mustChangePassword && !restrictions?.mfaSetupRequired;
  const location = useLocation();
  const meta = usePageMeta();
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState([]);
  const [otherTabs, setOtherTabs] = useState([]);
  const [viewers, setViewers] = useState([]);
  const listeners = useRef(new Map());
  const connectionId = useRef(null);
  const lastInput = useRef(Date.now());

  const subscribe = useCallback((event, handler) => {
    if (!listeners.current.has(event)) listeners.current.set(event, new Set());
    listeners.current.get(event).add(handler);
    return () => listeners.current.get(event)?.delete(handler);
  }, []);
  const dispatch = (event, data) => listeners.current.get(event)?.forEach((h) => h(data));

  /* ---- SSE connection with refresh-and-reconnect -------------------------------------- */
  useEffect(() => {
    if (!live) return undefined;
    let source;
    let retry;
    let attempt = 0;
    let closed = false;
    const connect = () => {
      source = new EventSource('/api/v1/events', { withCredentials: true });
      source.addEventListener('hello', (e) => {
        connectionId.current = JSON.parse(e.data).connectionId;
        attempt = 0;
        setConnected(true);
      });
      for (const event of ['notification', 'run.progress', 'run.finished', 'run.queued', 'tender.comment', 'tender.annotation']) {
        source.addEventListener(event, (e) => dispatch(event, JSON.parse(e.data)));
      }
      source.addEventListener('presence', (e) => setPresence(JSON.parse(e.data).entries ?? []));
      source.onerror = async () => {
        setConnected(false);
        if (source.readyState !== EventSource.CLOSED || closed) return;
        attempt += 1;
        try {
          await refreshSession();
        } catch {
          /* the HTTP layer handles a truly ended session */
        }
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      source?.close();
      setConnected(false);
    };
  }, [live]);

  /* ---- presence heartbeat (only while the tab is visible and the user is active) -------- */
  useEffect(() => {
    const mark = () => { lastInput.current = Date.now(); };
    for (const evt of ['pointerdown', 'keydown', 'scroll', 'touchstart']) window.addEventListener(evt, mark, { passive: true });
    return () => { for (const evt of ['pointerdown', 'keydown', 'scroll', 'touchstart']) window.removeEventListener(evt, mark); };
  }, []);

  const report = useCallback(async (extra = {}) => {
    if (!live || document.visibilityState !== 'visible' || Date.now() - lastInput.current > ACTIVE_WINDOW_MS) return;
    try {
      const result = await api.presence.report({
        tabId: TAB_ID, connectionId: connectionId.current ?? undefined, path: location.pathname + location.search,
        title: meta.title || 'PRISM', entityType: meta.entity?.type, entityId: meta.entity?.id, editing: meta.editing, ...extra,
      });
      setViewers(result.viewers ?? []);
    } catch {
      /* presence is best-effort */
    }
  }, [live, location.pathname, location.search, meta.title, meta.entity?.type, meta.entity?.id, meta.editing]);

  useEffect(() => {
    report();
    const id = setInterval(report, HEARTBEAT_MS);
    const onVisible = () => document.visibilityState === 'visible' && report();
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [report]);

  useEffect(() => {
    const leave = () => {
      if (!live) return;
      const csrf = document.cookie.split('; ').find((c) => c.startsWith('prism_csrf='))?.split('=')[1];
      fetch('/api/v1/presence', { method: 'POST', keepalive: true, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': decodeURIComponent(csrf ?? '') },
        body: JSON.stringify({ tabId: TAB_ID, path: location.pathname, title: meta.title || 'PRISM', leaving: true }) }).catch(() => {});
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [live, location.pathname, meta.title]);

  /* ---- other tabs of this browser (BroadcastChannel) ---------------------------------- */
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return undefined;
    const channel = new BroadcastChannel('prism-tabs');
    const tabs = new Map();
    const announce = () => channel.postMessage({ type: 'here', tabId: TAB_ID, path: location.pathname + location.search, title: meta.title || 'PRISM', at: Date.now() });
    channel.onmessage = (e) => {
      const msg = e.data;
      if (msg.tabId === TAB_ID) return;
      if (msg.type === 'here') tabs.set(msg.tabId, msg);
      if (msg.type === 'bye') tabs.delete(msg.tabId);
      if (msg.type === 'ping') announce();
      const cutoff = Date.now() - 60_000;
      setOtherTabs([...tabs.values()].filter((t) => t.at > cutoff));
    };
    announce();
    channel.postMessage({ type: 'ping', tabId: TAB_ID });
    const id = setInterval(announce, 25_000);
    const bye = () => channel.postMessage({ type: 'bye', tabId: TAB_ID });
    window.addEventListener('pagehide', bye);
    return () => { clearInterval(id); window.removeEventListener('pagehide', bye); channel.close(); };
  }, [location.pathname, location.search, meta.title]);

  const value = useMemo(() => ({ connected, presence, otherTabs, viewers, subscribe, tabId: TAB_ID }), [connected, presence, otherTabs, viewers, subscribe]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);

/** Subscribe to one SSE event type for the lifetime of a component. */
export function useRealtimeEvent(event, handler) {
  const { subscribe } = useRealtime();
  const saved = useRef(handler);
  saved.current = handler;
  useEffect(() => subscribe(event, (data) => saved.current(data)), [event, subscribe]);
}
