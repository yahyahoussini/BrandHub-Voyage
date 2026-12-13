import type { IconName } from '@voyage/ui';

export interface NavItem {
  to: string;
  /** A dictionary key. */
  label: string;
  icon: IconName;
}

/** The back office is small and every administrator has the same rights: one flat list, in working order. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'console.nav.overview', icon: 'dashboard' },
  { to: '/agencies', label: 'console.nav.agencies', icon: 'agency' },
  { to: '/subscriptions', label: 'console.nav.subscriptions', icon: 'calendar-range' },
  { to: '/plans', label: 'console.nav.plans', icon: 'package' },
  { to: '/admins', label: 'console.nav.admins', icon: 'shield' },
  { to: '/journal', label: 'console.nav.journal', icon: 'audit' },
];
