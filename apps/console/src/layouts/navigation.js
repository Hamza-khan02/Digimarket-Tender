import {
  BadgeCheck, BarChart3, CalendarDays, ClipboardCheck, FileStack, Globe2, LayoutDashboard, Settings, Sparkles, Star, UploadCloud, Users, Workflow,
} from 'lucide-react';

const OPERATE = ['Admin', 'Reviewer'];

export const NAV = [
  {
    group: 'Operate',
    items: [
      { to: '/', label: 'Operations Dashboard', short: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/ingestion', label: 'Data Ingestion', short: 'Ingestion', icon: UploadCloud, roles: OPERATE },
      { to: '/pipeline', label: 'Pipeline Runs', short: 'Runs', icon: Workflow },
      { to: '/assistant', label: 'AI Assistant', short: 'Assistant', icon: Sparkles, roles: OPERATE },
    ],
  },
  {
    group: 'Tenders',
    items: [
      { to: '/tenders', label: 'Tender Registry', short: 'Tenders', icon: FileStack },
      { to: '/validated', label: 'Validated Tenders', short: 'Validated', icon: BadgeCheck },
      { to: '/review', label: 'Review Queue', short: 'Review', icon: ClipboardCheck, badge: 'review' },
      { to: '/calendar', label: 'Deadline Calendar', short: 'Calendar', icon: CalendarDays },
      { to: '/watchlist', label: 'Watchlist', short: 'Watchlist', icon: Star },
    ],
  },
  {
    group: 'Platform',
    items: [
      { to: '/sources', label: 'Source Registry', short: 'Sources', icon: Globe2 },
      { to: '/reports', label: 'Insights & Reports', short: 'Reports', icon: BarChart3 },
      { to: '/users', label: 'Identity & Access', short: 'Users', icon: Users, roles: ['Admin'] },
      { to: '/settings', label: 'System Settings', short: 'Settings', icon: Settings },
    ],
  },
];

export const BOTTOM_NAV = ['/', '/tenders', '/review', '/pipeline'];

export const visibleNav = (role) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || i.roles.includes(role)) })).filter((g) => g.items.length);

export const allNavItems = (role) => visibleNav(role).flatMap((g) => g.items);
