/**
 * Shared state of the DGMarket AI assistant: the drawer, the full page and the topbar button all
 * read it, so closing the drawer never cuts off an answer that is still streaming.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../shared/api/api.js';
import { messageOf, problemOf } from '../../shared/api/http.js';
import { applyEvent } from './lib/chatEvents.js';
import { describePaste } from './lib/format.js';
import { readEvents } from './lib/sse.js';
import { postMessageStream } from './lib/stream.js';

const AssistantContext = createContext(null);
const ACTIVE_KEY = 'prism.assistant.chat';
let tempSeq = 0;
const tempId = (prefix) => `${prefix}-${Date.now()}-${(tempSeq += 1)}`;

const normalise = (m) => ({ ...m, attachments: m.attachments ?? [], results: m.results ?? [], batches: m.batches ?? [] });
const EMPTY_INPUTS = { notice_text: '', notice_url: '', attachments: '', script_name: '', crawled_at: '' };

export function AssistantProvider({ children }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('inputs');
  const [status, setStatus] = useState(null);
  const [statusProblem, setStatusProblem] = useState(null);
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(() => sessionStorage.getItem(ACTIVE_KEY));
  const [messages, setMessages] = useState([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState(false);
  const [inputs, setInputs] = useState(EMPTY_INPUTS);
  const [extraction, setExtraction] = useState({ loading: false, result: null, problem: null });
  const abortRef = useRef(null);
  const viewRef = useRef(0);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.assistant.status());
      setStatusProblem(null);
    } catch (err) {
      setStatusProblem(problemOf(err));
    }
  }, []);

  const refreshChats = useCallback(async () => {
    try {
      setChats(await api.assistant.chats());
    } catch {
      /* the status banner explains an outage */
    }
  }, []);

  /* first use: status + history; re-check every 10 s until the assistant is ready */
  useEffect(() => {
    if (!used) return undefined;
    void loadStatus();
    return undefined;
  }, [used, loadStatus]);
  const ready = status?.state === 'ready';
  useEffect(() => {
    if (!used || ready) return undefined;
    const id = setInterval(loadStatus, 10_000);
    return () => clearInterval(id);
  }, [used, ready, loadStatus]);
  useEffect(() => {
    if (used && ready) void refreshChats();
  }, [used, ready, refreshChats]);

  const loadChat = useCallback(async (id) => {
    const view = (viewRef.current += 1);
    if (!id) {
      setMessages([]);
      return;
    }
    setLoadingChat(true);
    try {
      let chat = await api.assistant.chat(id);
      if (viewRef.current !== view) return;
      setMessages(chat.messages.map(normalise));
      // the answer is still being produced (page reloaded, or another chat was open meanwhile)
      while (chat.busy && viewRef.current === view) {
        setMessages([...chat.messages.map(normalise),
          { id: 'pending', role: 'assistant', content: '', results: [], batches: [], attachments: [], streaming: true,
            stages: [{ stage: 'busy', label: 'Still processing this message…' }] }]);
        await new Promise((r) => setTimeout(r, 3000));
        chat = await api.assistant.chat(id);
        if (viewRef.current === view && !chat.busy) setMessages(chat.messages.map(normalise));
      }
    } catch (err) {
      if (viewRef.current !== view) return;
      if (problemOf(err).status === 404) {
        setActiveId(null);
        sessionStorage.removeItem(ACTIVE_KEY);
        setMessages([]);
      }
    } finally {
      if (viewRef.current === view) setLoadingChat(false);
    }
  }, []);

  useEffect(() => {
    if (used && ready && !busy) void loadChat(activeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the assistant becomes usable
  }, [used, ready, loadChat]);

  const selectChat = useCallback((id) => {
    if (busy) return;
    setActiveId(id);
    if (id) sessionStorage.setItem(ACTIVE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_KEY);
    void loadChat(id);
  }, [busy, loadChat]);

  const newChat = useCallback(() => selectChat(null), [selectChat]);

  const send = useCallback(async (text, files = []) => {
    if (busy || (!text.trim() && !files.length)) return;
    const view = describePaste(text);
    const attachments = files.map((f) => ({ id: tempId('f'), filename: f.name, size: f.size }));
    if (view.pasted) attachments.unshift({ id: tempId('p'), filename: `Pasted ${view.kind}`, size: view.pasted.length });
    const userMessage = { id: tempId('u'), role: 'user', content: view.pasted ? view.instruction : text, attachments, results: [], batches: [] };
    let currentId = tempId('a');
    // the id is captured when the update is queued: React may run queued updaters after the
    // message was renamed to its saved id (events that arrive in one chunk are batched)
    const update = (fn) => {
      const id = currentId;
      setMessages((list) => list.map((m) => (m.id === id ? fn(m) : m)));
    };
    setMessages((list) => [...list.map((m) => ({ ...m, question: null })), userMessage,
      { id: currentId, role: 'assistant', content: '', results: [], batches: [], attachments: [], streaming: true, stages: [] }]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let chatId = activeRef.current;
      if (!chatId) {
        chatId = (await api.assistant.createChat()).id;
        setActiveId(chatId);
        sessionStorage.setItem(ACTIVE_KEY, chatId);
        viewRef.current += 1;
      }
      let uploadIds = [];
      if (files.length) {
        update((m) => applyEvent(m, { event: 'stage', data: { stage: 'upload', label: `Uploading ${files.length} file${files.length === 1 ? '' : 's'}…` } }));
        const uploads = await Promise.all(files.map((f) => api.assistant.upload(chatId, f)));
        uploadIds = uploads.map((u) => u.id);
      }
      const response = await postMessageStream(chatId, { text, uploadIds }, controller.signal);
      for await (const event of readEvents(response, controller.signal)) {
        update((m) => applyEvent(m, event));
        if (event.event === 'assistant_message') {
          const savedId = event.data.id;
          setChats((list) => {
            const others = list.filter((c) => c.id !== chatId);
            const existing = list.find((c) => c.id === chatId);
            return [{ ...(existing ?? { id: chatId, created_at: new Date().toISOString() }), title: event.data.title ?? existing?.title, updated_at: new Date().toISOString() }, ...others];
          });
          const previousId = currentId;
          setMessages((list) => list.map((m) => (m.id === previousId ? { ...m, id: savedId } : m)));
          currentId = savedId;
        }
      }
    } catch (err) {
      if (controller.signal.aborted) update((m) => ({ ...m, stopped: true }));
      else update((m) => ({ ...m, error: err.problem?.detail ?? messageOf(err) }));
    } finally {
      update((m) => ({ ...m, streaming: false }));
      abortRef.current = null;
      setBusy(false);
      void refreshChats();
    }
  }, [busy, refreshChats]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const renameChat = useCallback(async (id, title) => {
    const chat = await api.assistant.renameChat(id, title);
    setChats((list) => list.map((c) => (c.id === id ? { ...c, ...chat } : c)));
  }, []);

  const deleteChat = useCallback(async (id) => {
    await api.assistant.deleteChat(id);
    setChats((list) => list.filter((c) => c.id !== id));
    if (activeRef.current === id) selectChat(null);
  }, [selectChat]);

  const extract = useCallback(async (body) => {
    setExtraction({ loading: true, result: null, problem: null });
    try {
      setExtraction({ loading: false, result: await api.assistant.extract(body), problem: null });
    } catch (err) {
      setExtraction({ loading: false, result: null, problem: problemOf(err) });
    }
  }, []);

  const openAssistant = useCallback((nextTab) => {
    setUsed(true);
    if (nextTab) setTab(nextTab);
    setOpen(true);
  }, []);

  /* the command palette (and anything else) can open the assistant with an event */
  useEffect(() => {
    const onOpen = (e) => openAssistant(e.detail?.tab);
    window.addEventListener('prism:assistant-open', onOpen);
    return () => window.removeEventListener('prism:assistant-open', onOpen);
  }, [openAssistant]);

  const value = useMemo(() => ({
    open, setOpen, openAssistant, tab, setTab, markUsed: () => setUsed(true),
    status, statusProblem, reloadStatus: loadStatus,
    chats, activeId, messages, loadingChat, busy, send, stop, answer: (v) => send(v), newChat, selectChat, renameChat, deleteChat,
    inputs, setInputs, resetInputs: () => setInputs(EMPTY_INPUTS), extraction, extract, clearExtraction: () => setExtraction({ loading: false, result: null, problem: null }),
  }), [open, openAssistant, tab, status, statusProblem, loadStatus, chats, activeId, messages, loadingChat, busy, send, stop, newChat,
    selectChat, renameChat, deleteChat, inputs, extraction, extract]);

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

/** The assistant state, or null where it is not available (Viewer role). */
export const useAssistant = () => useContext(AssistantContext);
