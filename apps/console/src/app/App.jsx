import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '../layouts/AppShell.jsx';
import { PageLoader } from '../shared/ui/index.js';
import { AuthProvider, useAuth } from './providers/AuthProvider.jsx';
import { PageMetaProvider } from './providers/PageMetaProvider.jsx';
import { RealtimeProvider } from './providers/RealtimeProvider.jsx';
import { ThemeProvider } from './providers/ThemeProvider.jsx';
import { ToastProvider } from './providers/ToastProvider.jsx';

const page = (loader, name) => lazy(() => loader().then((m) => ({ default: m[name] })));
const LoginPage = page(() => import('../features/auth/LoginPage.jsx'), 'LoginPage');
const MfaSetupPage = page(() => import('../features/auth/SetupPages.jsx'), 'MfaSetupPage');
const PasswordSetupPage = page(() => import('../features/auth/SetupPages.jsx'), 'PasswordSetupPage');
const DashboardPage = page(() => import('../features/dashboard/DashboardPage.jsx'), 'DashboardPage');
const TendersPage = page(() => import('../features/tenders/TendersPage.jsx'), 'TendersPage');
const TenderDetailPage = page(() => import('../features/tenders/TenderDetailPage.jsx'), 'TenderDetailPage');
const ReviewQueuePage = page(() => import('../features/review/ReviewQueuePage.jsx'), 'ReviewQueuePage');
const IngestionPage = page(() => import('../features/ingestion/IngestionPage.jsx'), 'IngestionPage');
const DocumentDetailPage = page(() => import('../features/ingestion/DocumentDetailPage.jsx'), 'DocumentDetailPage');
const RunsPage = page(() => import('../features/pipeline/RunsPage.jsx'), 'RunsPage');
const RunDetailPage = page(() => import('../features/pipeline/RunDetailPage.jsx'), 'RunDetailPage');
const CalendarPage = page(() => import('../features/workspace/CalendarPage.jsx'), 'CalendarPage');
const WatchlistPage = page(() => import('../features/workspace/WatchlistPage.jsx'), 'WatchlistPage');
const SourcesPage = page(() => import('../features/sources/SourcesPage.jsx'), 'SourcesPage');
const SourceDetailPage = page(() => import('../features/sources/SourceDetailPage.jsx'), 'SourceDetailPage');
const ReportsPage = page(() => import('../features/reports/ReportsPage.jsx'), 'ReportsPage');
const UsersPage = page(() => import('../features/users/UsersPage.jsx'), 'UsersPage');
const SettingsPage = page(() => import('../features/settings/SettingsPage.jsx'), 'SettingsPage');
const AssistantPage = page(() => import('../features/assistant/AssistantPage.jsx'), 'AssistantPage');
const ForbiddenPage = page(() => import('../features/errors/ErrorPages.jsx'), 'ForbiddenPage');
const NotFoundPage = page(() => import('../features/errors/ErrorPages.jsx'), 'NotFoundPage');

/** Signed-in users only; restricted sessions are sent to the step that lifts the restriction. */
function RequireAuth({ children }) {
  const { status, restrictions } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <PageLoader />;
  if (status !== 'authenticated') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (restrictions.mustChangePassword) return <Navigate to="/setup/password" replace />;
  if (restrictions.mfaSetupRequired) return <Navigate to="/setup/mfa" replace />;
  return children;
}

function RequireRestricted({ kind, children }) {
  const { status, restrictions } = useAuth();
  if (status === 'loading') return <PageLoader />;
  if (status !== 'authenticated') return <Navigate to="/login" replace />;
  if (kind === 'password' && !restrictions.mustChangePassword) return <Navigate to="/" replace />;
  if (kind === 'mfa' && (restrictions.mustChangePassword || !restrictions.mfaSetupRequired)) return <Navigate to={restrictions.mustChangePassword ? '/setup/password' : '/'} replace />;
  return children;
}

function RoleRoute({ roles, children }) {
  const { user } = useAuth();
  return roles.includes(user?.role) ? children : <ForbiddenPage />;
}

function AnonymousOnly({ children }) {
  const { status } = useAuth();
  if (status === 'loading') return <PageLoader />;
  return status === 'authenticated' ? <Navigate to="/" replace /> : children;
}

export function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <PageMetaProvider>
              <RealtimeProvider>
                <Suspense fallback={<PageLoader />}>
                  <Routes>
                    <Route path="/login" element={<AnonymousOnly><LoginPage /></AnonymousOnly>} />
                    <Route path="/setup/password" element={<RequireRestricted kind="password"><PasswordSetupPage /></RequireRestricted>} />
                    <Route path="/setup/mfa" element={<RequireRestricted kind="mfa"><MfaSetupPage /></RequireRestricted>} />
                    <Route element={<RequireAuth><AppShell /></RequireAuth>}>
                      <Route index element={<DashboardPage />} />
                      <Route path="tenders" element={<TendersPage />} />
                      <Route path="tenders/:id" element={<TenderDetailPage />} />
                      <Route path="validated" element={<TendersPage preset="validated" />} />
                      <Route path="review" element={<ReviewQueuePage />} />
                      <Route path="ingestion" element={<RoleRoute roles={['Admin', 'Reviewer']}><IngestionPage /></RoleRoute>} />
                      <Route path="assistant" element={<RoleRoute roles={['Admin', 'Reviewer']}><AssistantPage /></RoleRoute>} />
                      <Route path="ingestion/documents/:id" element={<DocumentDetailPage />} />
                      <Route path="pipeline" element={<RunsPage />} />
                      <Route path="pipeline/runs/:id" element={<RunDetailPage />} />
                      <Route path="calendar" element={<CalendarPage />} />
                      <Route path="watchlist" element={<WatchlistPage />} />
                      <Route path="sources" element={<SourcesPage />} />
                      <Route path="sources/:id" element={<SourceDetailPage />} />
                      <Route path="reports" element={<ReportsPage />} />
                      <Route path="users" element={<RoleRoute roles={['Admin']}><UsersPage /></RoleRoute>} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="403" element={<ForbiddenPage />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Route>
                  </Routes>
                </Suspense>
              </RealtimeProvider>
            </PageMetaProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
