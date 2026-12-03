/**
 * POSTs a chat message and returns the streaming Response (Server-Sent Events).
 * fetch, not axios: axios cannot hand over a live stream in the browser. Same session rules as
 * the axios client: same-origin cookies, the CSRF header, and one token refresh on a 401.
 */
import { readCookie, refreshSession } from '../../../shared/api/http.js';

export class StreamError extends Error {
  constructor(problem) {
    super(problem.detail ?? problem.title ?? 'The assistant request failed.');
    this.problem = problem;
  }
}

export async function postMessageStream(chatId, body, signal) {
  const send = () => fetch(`/api/v1/assistant/chats/${chatId}/messages`, {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-CSRF-Token': readCookie('prism_csrf') ?? '' },
    body: JSON.stringify(body),
  });
  let res = await send();
  if (res.status === 401) {
    await refreshSession().catch(() => {});
    res = await send();
  }
  if (!res.ok) {
    const problem = await res.json().catch(() => null);
    throw new StreamError({ status: res.status, ...(problem ?? { detail: `HTTP ${res.status}` }) });
  }
  return res;
}
