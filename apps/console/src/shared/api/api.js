/** Typed-by-convention API surface of the PRISM control plane (one place for every endpoint). */
import { http } from './http.js';

const data = (promise) => promise.then((r) => r.data);
const withEtag = (promise) => promise.then((r) => ({ ...r.data, etag: r.headers.etag ?? r.data.etag }));
const clean = (params) => Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
export const query = (params) => new URLSearchParams(clean(params)).toString();

export const api = {
  auth: {
    me: () => data(http.get('/auth/me')),
    login: (body) => data(http.post('/auth/login', body)),
    loginMfa: (body) => data(http.post('/auth/login/mfa', body)),
    logout: () => data(http.post('/auth/logout')),
    changePassword: (body) => data(http.put('/auth/password', body)),
    mfaSetup: () => data(http.post('/auth/mfa/setup')),
    mfaVerify: (code) => data(http.post('/auth/mfa/verify', { code })),
    mfaDisable: (body) => data(http.post('/auth/mfa/disable', body)),
    recoveryCodes: (code) => data(http.post('/auth/mfa/recovery-codes', { code })),
    sessions: () => data(http.get('/auth/sessions')),
    revokeSession: (id) => data(http.delete(`/auth/sessions/${id}`)),
  },
  dashboard: {
    stats: () => data(http.get('/dashboard/stats')),
    charts: (params) => data(http.get('/dashboard/charts', { params: clean(params) })),
    recentTenders: () => data(http.get('/dashboard/recent-tenders')),
    recentRuns: () => data(http.get('/dashboard/recent-runs')),
    recentDocuments: () => data(http.get('/dashboard/recent-documents')),
  },
  tenders: {
    list: (params, signal) => data(http.get('/tenders', { params: clean(params), signal })),
    get: (id) => withEtag(http.get(`/tenders/${id}`)),
    create: (body) => data(http.post('/tenders', body)),
    update: (id, body, etag) => withEtag(http.put(`/tenders/${id}`, body, { headers: { 'If-Match': etag } })),
    remove: (id) => data(http.delete(`/tenders/${id}`)),
    noticeText: (id) => data(http.get(`/tenders/${id}/notice-text`)),
    history: (id) => data(http.get(`/tenders/${id}/history`)),
    revalidate: (id) => data(http.post(`/tenders/${id}/revalidate`)),
    reprocess: (id, refreshAttachments = false) => data(http.post(`/tenders/${id}/reprocess`, { refreshAttachments })),
    result: (id, resultId) => data(http.get(`/tenders/${id}/results/${resultId}`)),
    acceptResult: (id, resultId, etag) => data(http.post(`/tenders/${id}/accept-result`, { resultId }, { headers: { 'If-Match': etag } })),
    linkParent: (id, parentId) => data(http.post(`/tenders/${id}/link-parent`, { parentId })),
    assign: (id, userId, dueAt) => data(http.post(`/tenders/${id}/assign`, { userId, dueAt })),
    bulk: (body) => data(http.post('/tenders/bulk', body)),
    exportUrl: (params) => `/api/v1/tenders/export?${query(params)}`,
    uploadAttachment: (id, attId, file, onUploadProgress) => {
      const form = new FormData();
      form.append('file', file);
      return data(http.post(`/tenders/${id}/attachments/${attId}/upload`, form, { onUploadProgress }));
    },
    retryAttachment: (id, attId) => data(http.post(`/tenders/${id}/attachments/${attId}/retry`)),
    attachmentFileUrl: (id, attId, inline = false) => `/api/v1/tenders/${id}/attachments/${attId}/file${inline ? '?inline=1' : ''}`,
    attachmentOcr: (id, attId) => data(http.get(`/tenders/${id}/attachments/${attId}/ocr`)),
    comments: (id) => data(http.get(`/tenders/${id}/comments`)),
    addComment: (id, body, parentId) => data(http.post(`/tenders/${id}/comments`, { body, parentId })),
    annotations: (id, params) => data(http.get(`/tenders/${id}/annotations`, { params: clean(params) })),
    addAnnotation: (id, body) => data(http.post(`/tenders/${id}/annotations`, body)),
  },
  comments: {
    update: (id, body) => data(http.put(`/comments/${id}`, { body })),
    remove: (id) => data(http.delete(`/comments/${id}`)),
  },
  annotations: {
    update: (id, body) => data(http.put(`/annotations/${id}`, body)),
    remove: (id) => data(http.delete(`/annotations/${id}`)),
  },
  review: {
    queue: (params, signal) => data(http.get('/validation/review', { params: clean(params), signal })),
    approve: (id, note, etag) => data(http.post(`/validation/${id}/approve`, { note }, { headers: { 'If-Match': etag } })),
    reject: (id, reason, etag) => data(http.post(`/validation/${id}/reject`, { reason }, { headers: { 'If-Match': etag } })),
    revalidate: (id) => data(http.post(`/validation/${id}/revalidate`)),
    resolveIssue: (id, issueId, note) => data(http.post(`/validation/${id}/issues/${issueId}/resolve`, { note })),
  },
  documents: {
    list: (params, signal) => data(http.get('/documents', { params: clean(params), signal })),
    get: (id) => data(http.get(`/documents/${id}`)),
    records: (id, params) => data(http.get(`/documents/${id}/records`, { params: clean(params) })),
    upload: (form, onUploadProgress) => data(http.post('/documents/upload', form, { onUploadProgress, validateStatus: (s) => s === 201 || s === 422 })),
    inspect: (id) => data(http.post(`/documents/${id}/inspect`, undefined, { timeout: 240_000 })),
    createTender: (id, body) => data(http.post(`/documents/${id}/create-tender`, body)),
    applyCandidate: (id, body) => data(http.post(`/documents/${id}/apply-candidate`, body)),
    remove: (id) => data(http.delete(`/documents/${id}`)),
    downloadUrl: (id) => `/api/v1/documents/${id}/download`,
  },
  runs: {
    start: (body) => data(http.post('/extraction/start', body)),
    list: (params, signal) => data(http.get('/extraction/runs', { params: clean(params), signal })),
    get: (id) => data(http.get(`/extraction/runs/${id}`)),
    items: (id, params) => data(http.get(`/extraction/runs/${id}/items`, { params: clean(params) })),
    logs: (id) => data(http.get(`/extraction/runs/${id}/logs`)),
    retry: (id) => data(http.post(`/extraction/runs/${id}/retry`)),
    cancel: (id) => data(http.post(`/extraction/runs/${id}/cancel`)),
  },
  sources: {
    list: () => data(http.get('/sources')),
    get: (id) => data(http.get(`/sources/${id}`)),
    update: (id, body) => data(http.put(`/sources/${id}`, body)),
    healthCheck: (id) => data(http.post(`/sources/${id}/health-check`)),
    healthHistory: (id) => data(http.get(`/sources/${id}/health-history`)),
    sync: () => data(http.post('/sources/sync')),
  },
  glossary: {
    list: (params) => data(http.get('/glossary', { params: clean(params) })),
    create: (body) => data(http.post('/glossary', body)),
    update: (id, body) => data(http.put(`/glossary/${id}`, body)),
    remove: (id) => data(http.delete(`/glossary/${id}`)),
  },
  users: {
    list: (params) => data(http.get('/users', { params: clean(params) })),
    directory: () => data(http.get('/users/directory')),
    create: (body) => data(http.post('/users', body)),
    update: (id, body) => data(http.put(`/users/${id}`, body)),
    resetPassword: (id) => data(http.post(`/users/${id}/reset-password`)),
    unlock: (id) => data(http.post(`/users/${id}/unlock`)),
    resetMfa: (id) => data(http.post(`/users/${id}/reset-mfa`)),
  },
  system: {
    health: () => data(http.get('/system/health')),
    settings: () => data(http.get('/settings')),
    setSetting: (key, value) => data(http.put(`/settings/${encodeURIComponent(key)}`, { value })),
    auditLog: (params) => data(http.get('/audit-log', { params: clean(params) })),
  },
  notifications: {
    list: (params) => data(http.get('/notifications', { params: clean(params) })),
    read: (body) => data(http.post('/notifications/read', body)),
  },
  workspace: {
    preferences: () => data(http.get('/me/preferences')),
    savePreferences: (body) => data(http.put('/me/preferences', body)),
    views: (page) => data(http.get('/views', { params: clean({ page }) })),
    saveView: (body) => data(http.post('/views', body)),
    updateView: (id, body) => data(http.put(`/views/${id}`, body)),
    deleteView: (id) => data(http.delete(`/views/${id}`)),
    watchlist: () => data(http.get('/watchlist')),
    watch: (id) => data(http.post(`/watchlist/${id}`)),
    unwatch: (id) => data(http.delete(`/watchlist/${id}`)),
    calendar: (params) => data(http.get('/calendar', { params: clean(params) })),
    search: (q, signal) => data(http.get('/search', { params: { q }, signal })),
  },
  presence: {
    list: () => data(http.get('/presence')),
    report: (body) => data(http.post('/presence', body)),
  },
  reports: {
    summary: (params) => data(http.get('/reports/summary', { params: clean(params) })),
    exportUrl: (params) => `/api/v1/reports/export?${query(params)}`,
  },
  /** DGMarket AI assistant (PRISM proxies the assistant sidecar; chats are private to each user). */
  assistant: {
    status: () => data(http.get('/assistant/status')),
    chats: () => data(http.get('/assistant/chats')).then((r) => r.data),
    createChat: () => data(http.post('/assistant/chats', {})),
    chat: (id) => data(http.get(`/assistant/chats/${id}`)),
    renameChat: (id, title) => data(http.patch(`/assistant/chats/${id}`, { title })),
    deleteChat: (id) => data(http.delete(`/assistant/chats/${id}`)),
    upload: (chatId, file, onUploadProgress) => {
      const form = new FormData();
      form.append('chatId', chatId);
      form.append('file', file);
      return data(http.post('/assistant/uploads', form, { onUploadProgress, timeout: 10 * 60_000 }));
    },
    extract: (body, signal) => data(http.post('/assistant/extract', body, { timeout: 16 * 60_000, signal })),
    resultText: (id) => data(http.get(`/assistant/results/${id}/download`, { responseType: 'text', transformResponse: (x) => x })),
    downloadResult: (id) => downloadFile(`/assistant/results/${id}/download`, `assistant-result-${id.slice(0, 8)}.json`),
    downloadBatch: (id) => downloadFile(`/assistant/batches/${id}/download`, `assistant-batch-${id.slice(0, 8)}.zip`),
  },
};

/** Authenticated download (goes through the refresh interceptor), saved under the server's file name. */
export async function downloadFile(url, fallbackName) {
  const res = await http.get(url, { responseType: 'blob', timeout: 5 * 60_000 });
  const disposition = res.headers['content-disposition'] ?? '';
  const name = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1] ?? fallbackName;
  const href = URL.createObjectURL(res.data);
  const a = Object.assign(document.createElement('a'), { href, download: decodeURIComponent(name) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
