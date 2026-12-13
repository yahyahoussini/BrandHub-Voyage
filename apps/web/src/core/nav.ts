// The primary navigation: what the discovered modules declare, cut down to what this user may open.
import { useMemo } from 'react';
import { useI18n } from '@voyage/ui';
import { useAuth } from './auth';
import { NAV_GROUPS, type NavGroup, type NavItem } from './module';
import { moduleNavItems } from './registry';

export interface NavSection {
  group: NavGroup;
  items: NavItem[];
}

const DEFAULT_ORDER = 100;

// The shell's own entry for the first page, unless a module brings one.
const HOME_ITEM: NavItem = { to: '/', label: 'shell.nav.home', icon: 'home', group: 'home', order: 0 };
const ALL_ITEMS: readonly NavItem[] = moduleNavItems.some((item) => item.to === '/') ? moduleNavItems : [HOME_ITEM, ...moduleNavItems];

/** The groups that have at least one entry for this user, in the fixed group order; entries by `order`, then by name. */
export function useNavSections(): NavSection[] {
  const { can } = useAuth();
  const { t, lang } = useI18n();
  return useMemo(() => {
    const visible = ALL_ITEMS.filter((item) => can(item.permission));
    return NAV_GROUPS.map((group) => ({
      group,
      items: visible
        .filter((item) => item.group === group)
        .sort((a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER) || t(a.label).localeCompare(t(b.label), lang)),
    })).filter((section) => section.items.length > 0);
  }, [can, t, lang]);
}
