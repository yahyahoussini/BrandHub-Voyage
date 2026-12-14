// Pieces the settings screens share: the links between the six pages, text that reads left to right, a paused text filter
// and the name of a role or a right in the reader's language.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Icon, Input, useDebounced, type IconName, type Lang } from '@voyage/ui';
import type { PermissionRule } from '../../core/module';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import type { Label } from './data';

/** Who may open each settings page: the same rules as the routes in index.tsx. */
export const PAGE_RIGHTS = {
  agency: ['settings.manage', 'users.manage', 'audit.read'],
  branches: ['settings.manage', 'users.manage'],
  users: 'users.manage',
  roles: ['settings.manage', 'users.manage'],
  journal: 'audit.read',
  messages: 'settings.manage',
} as const satisfies Record<string, PermissionRule>;

const PAGES: ReadonlyArray<{ id: keyof typeof PAGE_RIGHTS; to: string; icon: IconName }> = [
  { id: 'agency', to: '/settings', icon: 'agency' },
  { id: 'branches', to: '/settings/branches', icon: 'branch' },
  { id: 'users', to: '/settings/users', icon: 'users' },
  { id: 'roles', to: '/settings/roles', icon: 'shield' },
  { id: 'messages', to: '/settings/messages', icon: 'chat' },
  { id: 'journal', to: '/settings/journal', icon: 'audit' },
];

/** The settings pages the user may open, as links: the application's menu has one "Paramètres" entry for all of them. */
export function SettingsNav() {
  const { t } = useI18n();
  const { can } = useAuth();
  return (
    <nav className="settings-nav" aria-label={t('settings.nav.label')}>
      {PAGES.filter((page) => can(PAGE_RIGHTS[page.id])).map((page) => (
        <NavLink key={page.id} to={page.to} end className="settings-nav__link">
          <Icon name={page.icon} />
          <span>{t(`settings.nav.${page.id}`)}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/** Phone numbers, e-mails, codes and identifiers read left to right in every language. */
export function Ltr({ children }: { children: ReactNode }) {
  if (children === null || children === undefined || children === '') return <>—</>;
  return (
    <span dir="ltr" className="settings-ltr">
      {children}
    </span>
  );
}

/** A text filter that is applied once typing pauses (each change is a request). */
export function FilterText({ value, onCommit, maxLength, dir }: { value: string; onCommit: (value: string) => void; maxLength: number; dir?: 'ltr' }) {
  const [text, setText] = useState(value);
  const settled = useDebounced(text, 400);
  // What the list is filtered by now: tells a change made here from one made elsewhere ("Réinitialiser", the address).
  const applied = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  useEffect(() => {
    if (value === applied.current) return;
    applied.current = value;
    setText(value);
  }, [value]);

  useEffect(() => {
    const next = settled.trim();
    if (next === applied.current) return;
    applied.current = next;
    commit.current(next);
  }, [settled]);

  return <Input value={text} onValueChange={setText} maxLength={maxLength} dir={dir} autoComplete="off" />;
}

/** The server words rights and their groups in the three languages. */
export function labelOf(label: Label, lang: Lang): string {
  return label[lang];
}

/** A role's name in the reader's language; roles the agency created may have only their French name. */
export function roleName(role: { name: string; name_ar?: string | null; name_en?: string | null }, lang: Lang): string {
  if (lang === 'ar') return role.name_ar || role.name;
  if (lang === 'en') return role.name_en || role.name;
  return role.name;
}

/** On a desk the search box is ready to type in; on a phone that would open the keyboard over the list. */
export const DESK = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
