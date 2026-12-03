/**
 * HTTP client: same-origin cookies, CSRF double-submit header, transparent access-token
 * refresh (single in-flight refresh shared by concurrent requests), Problem Details parsing.
 */
import axios from 'axios';

export const http = axios.create({ baseURL: '/api/v1', withCredentials: true, timeout: 120_000 });

export function readCookie(name) {
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

http.interceptors.request.use((config) => {
  const method = (config.method ?? 'get').toLowerCase();
  if (!['get', 'head', 'options'].includes(method)) {
    const csrf = readCookie('prism_csrf');
    if (csrf) config.headers['X-CSRF-Token'] = csrf;
  }
  return config;
});

let refreshing = null;
const NO_REFRESH = ['/auth/login', '/auth/login/mfa', '/auth/refresh'];

export function refreshSession() {
  refreshing ??= http.post('/auth/refresh').finally(() => {
    refreshing = null;
  });
  return refreshing;
}

http.interceptors.response.use(undefined, async (error) => {
  const { config, response } = error;
  const code = response?.data?.code;
  const retriable = response?.status === 401 && config && !config._retried && !NO_REFRESH.some((p) => config.url?.startsWith(p));
  if (retriable && ['TOKEN_EXPIRED', 'UNAUTHENTICATED', 'TOKEN_REVOKED'].includes(code)) {
    config._retried = true;
    try {
      await refreshSession();
      return http(config);
    } catch (refreshError) {
      const refreshCode = refreshError.response?.data?.code;
      if (refreshCode === 'REFRESH_SUPERSEDED') return http(config); // another tab rotated first: cookies are fresh
      window.dispatchEvent(new CustomEvent('prism:session-ended', { detail: { code: refreshCode ?? code } }));
      throw refreshError;
    }
  }
  if (response?.status === 401 && ['SESSION_INVALIDATED', 'SESSION_REVOKED', 'SESSION_IDLE'].includes(code)) {
    window.dispatchEvent(new CustomEvent('prism:session-ended', { detail: { code } }));
  }
  throw error;
});

/** Normalises any error into an RFC 9457-shaped object for the UI. */
export function problemOf(error) {
  if (error?.response?.data && typeof error.response.data === 'object' && error.response.data.code) {
    return { status: error.response.status, ...error.response.data };
  }
  if (error?.code === 'ECONNABORTED') return { status: 0, code: 'TIMEOUT', title: 'Timed out', detail: 'The server took too long to answer.' };
  if ([502, 503, 504].includes(error?.response?.status)) return apiUnreachable(error.response.status); // proxy answered, API did not
  if (error?.response) return { status: error.response.status, code: 'HTTP_ERROR', title: 'Request failed', detail: `HTTP ${error.response.status}` };
  if (axios.isCancel?.(error)) return { status: 0, code: 'CANCELLED', title: 'Cancelled', detail: 'The request was cancelled.' };
  return { ...apiUnreachable(0), code: 'NETWORK', title: 'Network error' };
}

function apiUnreachable(status) {
  return {
    status,
    code: 'API_UNREACHABLE',
    title: 'PRISM API unreachable',
    detail: import.meta.env.DEV
      ? 'The console cannot reach the PRISM API on port 4000. Check the [api] lines in the terminal running "npm run dev".'
      : 'The PRISM service is temporarily unavailable. Try again in a moment.',
  };
}

/** Problem codes meaning "the platform is down", as opposed to "your request was wrong". */
export const OUTAGE_CODES = new Set(['DATABASE_UNAVAILABLE', 'DATABASE_NOT_MIGRATED', 'API_UNREACHABLE', 'NETWORK', 'TIMEOUT']);

export const messageOf = (error) => {
  const p = problemOf(error);
  return p.errors?.length ? `${p.detail} ${p.errors.map((e) => `${e.path ? `${e.path}: ` : ''}${e.message}`).join('; ')}` : p.detail ?? p.title;
};
