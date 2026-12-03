import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronsLeft, ChevronsRight, LogOut, Menu as MenuIcon, MoreHorizontal, Search, Sparkles, UserRound, X } from 'lucide-react';
import { useAuth } from '../app/providers/AuthProvider.jsx';
import { usePageMeta } from '../app/providers/PageMetaProvider.jsx';
import { useRealtime, useRealtimeEvent } from '../app/providers/RealtimeProvider.jsx';
import { AssistantDrawer } from '../features/assistant/AssistantDrawer.jsx';
import { AssistantProvider, useAssistant } from '../features/assistant/AssistantProvider.jsx';
import { api } from '../shared/api/api.js';
import { useLocalStorage, useMediaQuery } from '../shared/hooks/index.js';
import { cn } from '../shared/lib/format.js';
import { Avatar, IconButton, Kbd, Menu } from '../shared/ui/index.js';
import { CommandPalette } from './CommandPalette.jsx';
import { IdleGuard } from './IdleGuard.jsx';
import { BOTTOM_NAV, allNavItems, visibleNav } from './navigation.js';
import { NotificationCenter } from './NotificationCenter.jsx';
import { ThemePicker } from './ThemePicker.jsx';

function useReviewCount() {
  const [count, setCount] = useState(null);
  const load = useCallback(() => api.dashboard.stats().then((s) => setCount(s.review)).catch(() => {}), []);
  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);
  useRealtimeEvent('run.finished', load);
  return count;
}

function useRecentPages() {
  const location = useLocation();
  const { title } = usePageMeta();
  const [, setRecent] = useLocalStorage('prism.recentPages', []);
  useEffect(() => {
    if (!title) return;
    const path = location.pathname + location.search;
    setRecent((list) => [{ path, title, at: Date.now() }, ...list.filter((p) => p.path !== path)].slice(0, 12));
  }, [location.pathname, location.search, title, setRecent]);
}

function SidebarContent({ collapsed, onNavigate, reviewCount }) {
  const { user } = useAuth();
  return (
    <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-4 scrollbar-thin">
      {visibleNav(user?.role).map((group) => (
        <div key={group.group}>
          {!collapsed && <p className="mb-1.5 px-3 text-[0.68rem] font-semibold tracking-wider text-brand-muted/80 uppercase">{group.group}</p>}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} onClick={onNavigate} title={collapsed ? item.label : undefined}
                  className={({ isActive }) => cn('group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    collapsed && 'justify-center px-0',
                    isActive ? 'bg-white/12 text-brand-fg shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]' : 'text-brand-muted hover:bg-white/6 hover:text-brand-fg')}>
                  {({ isActive }) => (
                    <>
                      {isActive && <span className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-accent" aria-hidden />}
                      <item.icon className="size-[1.15rem] shrink-0" aria-hidden />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {item.badge === 'review' && reviewCount > 0 && (
                        <span className={cn('rounded-full bg-accent px-1.5 text-[0.68rem] leading-5 font-semibold text-accent-fg tabular', collapsed ? 'absolute -top-1 right-1' : 'ml-auto')}>
                          {reviewCount > 999 ? '999+' : reviewCount}
                        </span>
                      )}
                      {isActive && <span className="sr-only">(current page)</span>}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand({ collapsed }) {
  return (
    <Link to="/" className={cn('flex items-center gap-2.5 px-5 py-4', collapsed && 'justify-center px-0')}>
      <img src="/prism.svg" alt="" className="size-8 rounded-lg ring-1 ring-white/10" />
      {!collapsed && (
        <span className="leading-tight">
          <span className="block text-[0.95rem] font-semibold tracking-wide text-brand-fg">PRISM</span>
          <span className="block text-[0.65rem] text-brand-muted">Tender intelligence</span>
        </span>
      )}
    </Link>
  );
}

function Breadcrumbs() {
  const { title, breadcrumbs } = usePageMeta();
  return (
    <div className="min-w-0">
      {breadcrumbs.length > 0 && (
        <ol className="hidden items-center gap-1 text-xs text-fg-3 sm:flex" aria-label="Breadcrumb">
          {breadcrumbs.map((crumb) => (
            <li key={crumb.label} className="inline-flex items-center gap-1">
              {crumb.to ? <Link to={crumb.to} className="hover:text-fg">{crumb.label}</Link> : <span>{crumb.label}</span>}
              <ChevronRight className="size-3" aria-hidden />
            </li>
          ))}
        </ol>
      )}
      <p className="truncate text-sm font-semibold text-fg sm:text-base" aria-current="page">{title}</p>
    </div>
  );
}

function PageViewers() {
  const { viewers } = useRealtime();
  if (!viewers.length) return null;
  return (
    <div className="hidden items-center gap-2 md:flex" title={`Also viewing: ${viewers.map((v) => v.name).join(', ')}`}>
      <div className="flex -space-x-2">{viewers.slice(0, 4).map((v) => <Avatar key={v.key} name={v.name} size="sm" />)}</div>
      <span className="text-xs text-fg-3">also here{viewers.some((v) => v.editing) ? ' · editing' : ''}</span>
    </div>
  );
}

/** Topbar button that opens the DGMarket AI Assistant (Admin and Reviewer only). */
function AssistantButton() {
  const assistant = useAssistant();
  if (!assistant) return null;
  return (
    <button type="button" onClick={() => assistant.openAssistant()} aria-label="AI Assistant" title="DGMarket AI Assistant"
      className="relative inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-accent-text transition-colors hover:bg-accent-soft">
      <Sparkles className="size-5" aria-hidden />
      <span className="hidden xl:inline">AI Assistant</span>
      {assistant.busy && <span className="absolute top-1.5 right-1.5 size-2 animate-pulse rounded-full bg-accent" aria-label="Answer in progress" />}
    </button>
  );
}

/** The assistant exists only for roles that may use it; Viewers get no provider, so no button and no drawer. */
export function AppShell() {
  const { canOperate } = useAuth();
  return canOperate ? <AssistantProvider><ShellLayout /></AssistantProvider> : <ShellLayout />;
}

function ShellLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [collapsed, setCollapsed] = useLocalStorage('prism.sidebarCollapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const reviewCount = useReviewCount();
  useRecentPages();

  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const bottomItems = allNavItems(user?.role).filter((i) => BOTTOM_NAV.includes(i.to));

  return (
    <div className="min-h-dvh bg-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:shadow-pop">Skip to content</a>

      {/* desktop sidebar */}
      <aside className={cn('no-print fixed inset-y-0 left-0 z-30 hidden flex-col bg-brand lg:flex transition-[width] duration-200', collapsed ? 'w-[4.5rem]' : 'w-64')}>
        <Brand collapsed={collapsed} />
        <SidebarContent collapsed={collapsed} reviewCount={reviewCount} />
        <button type="button" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="m-3 flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs text-brand-muted hover:bg-white/6 hover:text-brand-fg">
          {collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
        </button>
      </aside>

      {/* drawer sidebar (tablet & phone) */}
      {mobileOpen && !isDesktop && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/50 animate-[fade-in_150ms]" onClick={() => setMobileOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-brand shadow-pop animate-[slide-in-right_200ms_ease-out_reverse]" aria-label="Navigation">
            <div className="flex items-center justify-between pr-3"><Brand /><IconButton icon={X} label="Close menu" className="text-brand-muted hover:bg-white/10 hover:text-brand-fg" onClick={() => setMobileOpen(false)} /></div>
            <SidebarContent onNavigate={() => setMobileOpen(false)} reviewCount={reviewCount} />
          </aside>
        </div>
      )}

      <div className={cn('flex min-h-dvh flex-col transition-[padding] duration-200', collapsed ? 'lg:pl-[4.5rem]' : 'lg:pl-64')}>
        <header className="no-print sticky top-0 z-20 border-b border-border bg-surface/85 backdrop-blur supports-[backdrop-filter]:bg-surface/75">
          <div className="flex h-16 items-center gap-2 px-3 sm:gap-3 sm:px-6">
            <IconButton icon={MenuIcon} label="Open menu" className="lg:hidden" onClick={() => setMobileOpen(true)} />
            <div className="min-w-0 flex-1"><Breadcrumbs /></div>
            <PageViewers />
            <button type="button" onClick={() => setPaletteOpen(true)}
              className="hidden h-9 w-56 items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 text-sm text-fg-3 hover:border-border-strong md:flex xl:w-72">
              <Search className="size-4" aria-hidden /><span className="flex-1 text-left">Search tenders, runs…</span><Kbd>Ctrl K</Kbd>
            </button>
            <IconButton icon={Search} label="Search" className="md:hidden" onClick={() => setPaletteOpen(true)} />
            <AssistantButton />
            <NotificationCenter />
            <ThemePicker />
            <Menu
              trigger={({ toggle }) => (
                <button type="button" onClick={toggle} className="flex items-center gap-2 rounded-lg p-1 hover:bg-surface-2" aria-label="Account menu">
                  <Avatar name={user?.fullName} />
                  <span className="hidden text-left leading-tight xl:block">
                    <span className="block max-w-36 truncate text-sm font-medium text-fg">{user?.fullName}</span>
                    <span className="block text-xs text-fg-3">{user?.role}</span>
                  </span>
                </button>
              )}
              items={[
                { label: 'Profile & security', icon: UserRound, onClick: () => navigate('/settings?tab=security') },
                'divider',
                { label: 'Sign out', icon: LogOut, danger: true, onClick: () => logout() },
              ]}
            />
          </div>
        </header>

        <main id="main" className="flex-1 px-3 pt-4 pb-24 sm:px-6 sm:pt-6 lg:px-8 lg:pb-10" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      {/* bottom navigation (phones) */}
      <nav aria-label="Quick navigation" className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 backdrop-blur safe-bottom sm:hidden">
        <ul className="grid grid-cols-5">
          {bottomItems.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.end}
                className={({ isActive }) => cn('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-medium', isActive ? 'text-accent-text' : 'text-fg-3')}>
                <item.icon className="size-5" aria-hidden />
                {item.short}
                {item.badge === 'review' && reviewCount > 0 && <span className="absolute top-1.5 right-[calc(50%-1.2rem)] size-2 rounded-full bg-accent" aria-label={`${reviewCount} to review`} />}
              </NavLink>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => setMobileOpen(true)} className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-[0.68rem] font-medium text-fg-3">
              <MoreHorizontal className="size-5" aria-hidden />More
            </button>
          </li>
        </ul>
      </nav>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <AssistantDrawer />
      <IdleGuard />
    </div>
  );
}
