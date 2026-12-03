import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../../shared/api/api.js';
import { OUTAGE_CODES, problemOf } from '../../shared/api/http.js';
import { useTheme } from './ThemeProvider.jsx';

const AuthContext = createContext(null);
const OUTAGE_RECHECK_MS = 10_000;

const SESSION_END_MESSAGES = {
  SESSION_IDLE: 'You were signed out after a period of inactivity.',
  SESSION_REVOKED: 'Your session was revoked for your security. Please sign in again.',
  SESSION_INVALIDATED: 'Your account changed (password, role or status). Please sign in again.',
  SESSION_EXPIRED: 'Your session expired. Please sign in again.',
};

export function AuthProvider({ children }) {
  const theme = useTheme();
  const [state, setState] = useState({ status: 'loading', user: null, restrictions: {}, notice: null, outage: null });

  const loadMe = useCallback(async () => {
    try {
      const me = await api.auth.me();
      theme.adoptServerPreferences(me.user.preferences);
      setState({ status: 'authenticated', user: me.user, restrictions: me.restrictions ?? {}, notice: null, outage: null });
      return me;
    } catch (error) {
      // 401 = simply not signed in; an outage (API down, SQL Server offline) is shown on the sign-in page
      const problem = problemOf(error);
      const outage = OUTAGE_CODES.has(problem.code) || problem.status >= 500 ? problem : null;
      setState((s) => ({ ...s, status: 'anonymous', user: null, restrictions: {}, outage }));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  // While the platform is down, re-check quietly so the console recovers on its own.
  const outageCode = state.outage?.code;
  useEffect(() => {
    if (!outageCode) return undefined;
    const timer = setInterval(loadMe, OUTAGE_RECHECK_MS);
    return () => clearInterval(timer);
  }, [outageCode, loadMe]);

  useEffect(() => {
    const onEnded = (e) => {
      theme.stopSync();
      setState({ status: 'anonymous', user: null, restrictions: {}, notice: SESSION_END_MESSAGES[e.detail?.code] ?? 'Please sign in again.' });
    };
    window.addEventListener('prism:session-ended', onEnded);
    return () => window.removeEventListener('prism:session-ended', onEnded);
  }, [theme]);

  const value = useMemo(() => ({
    ...state,
    isAdmin: state.user?.role === 'Admin',
    canOperate: ['Admin', 'Reviewer'].includes(state.user?.role),
    hasRole: (...roles) => roles.includes(state.user?.role),
    refresh: loadMe,
    async login(email, password) {
      const result = await api.auth.login({ email, password });
      if (result.status === 'mfa_required') return result;
      await loadMe();
      return result;
    },
    async loginWithMfa(challengeToken, code, recoveryCode) {
      const result = await api.auth.loginMfa({ challengeToken, ...(code ? { code } : { recoveryCode }) });
      await loadMe();
      return result;
    },
    async logout(notice) {
      try {
        await api.auth.logout();
      } catch {
        /* session may already be gone */
      }
      theme.stopSync();
      setState({ status: 'anonymous', user: null, restrictions: {}, notice: notice ?? null });
    },
    clearNotice: () => setState((s) => ({ ...s, notice: null })),
  }), [state, loadMe, theme]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
