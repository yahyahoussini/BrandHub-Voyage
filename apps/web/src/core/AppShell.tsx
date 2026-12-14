// The frame around every screen: the blue header (brand, agency, user menu), the navigation built from the
// discovered modules and the user's permissions (a side column from 960px, a drawer below), and the page.
import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router-dom';
import { AppLink, Drawer, Icon, IconButton, LANGS, LANG_NAMES, Menu, Skeleton, useI18n, type MenuItem } from '@voyage/ui';
import { useAuth, useSessionLockActions } from './auth';
import { BrandMark } from './BrandMark';
import { useNavSections, type NavSection } from './nav';
import { groupKey } from './shell-dictionary';

const WIDE = '(min-width: 960px)';

function initials(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return '';
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  return [first, last].map((word) => (word ? (Array.from(word)[0] ?? '') : '')).join('').toLocaleUpperCase();
}

function NavList({ sections, onNavigate }: { sections: NavSection[]; onNavigate?: () => void }) {
  const { t } = useI18n();
  const base = useId();
  return (
    <nav className="app-nav" aria-label={t('shell.nav.label')}>
      {sections.map((section) => {
        const headingId = `${base}-${section.group}`;
        const titled = section.group !== 'home';
        return (
          <div key={section.group} className="app-nav__group">
            {titled ? (
              <h2 className="app-nav__heading" id={headingId}>
                {t(groupKey(section.group))}
              </h2>
            ) : null}
            <ul className="app-nav__list" aria-labelledby={titled ? headingId : undefined}>
              {section.items.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.to === '/'} className="app-nav__link" onClick={onNavigate}>
                    <Icon name={item.icon} size={20} />
                    <span className="bv-truncate">{t(item.label)}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function PageLoading() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t('common.loading')}>
      <Skeleton variant="block" height={40} width="40%" />
      <div className="app-loading__body">
        <Skeleton lines={4} />
      </div>
    </div>
  );
}

export function AppShell() {
  const { t, lang, setLang } = useI18n();
  const { user, agency, signOut } = useAuth();
  const lockActions = useSessionLockActions();
  const sections = useNavSections();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const shownPath = useRef(location.pathname);

  // After a navigation, keyboard and screen-reader users continue from the new page instead of the link they
  // left behind. A page that already put the focus somewhere inside itself keeps it.
  useEffect(() => {
    if (shownPath.current === location.pathname) return;
    shownPath.current = location.pathname;
    const main = mainRef.current;
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }, [location.pathname]);

  // The drawer belongs to narrow screens: turning a tablet to landscape brings the side column back.
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const onChange = () => {
      if (wide.matches) setDrawerOpen(false);
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);

  const userMenu: MenuItem[] = [
    { type: 'heading', label: user.email },
    { id: 'profile', label: t('shell.user.profile'), icon: 'user', to: '/profile' },
    { id: 'password', label: t('shell.user.change_password'), icon: 'key', to: '/change-password' },
    { type: 'separator' },
    { type: 'heading', label: t('common.language') },
    ...LANGS.map((value): MenuItem => ({ id: `lang-${value}`, label: LANG_NAMES[value], checked: value === lang, onSelect: () => setLang(value) })),
    { type: 'separator' },
    ...(lockActions ? [{ id: 'lock', label: t('common.lock.action'), icon: 'lock', onSelect: () => lockActions.lock('manual') } satisfies MenuItem] : []),
    { id: 'sign-out', label: t('shell.user.sign_out'), icon: 'sign-out', onSelect: () => void signOut() },
  ];

  return (
    <div className="app">
      <a className="app-skip" href="#app-main">
        {t('common.skip_to_content')}
      </a>
      <header className="app-header bv-on-brand">
        <IconButton className="app-header__burger" icon="menu" label={t('shell.nav.open')} aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)} />
        <AppLink to="/" className="app-header__brand" aria-label={`BrandHub Voyage, ${t('shell.nav.home')}`}>
          <BrandMark height={24} />
        </AppLink>
        <span className="app-header__agency bv-truncate">{agency.trade_name}</span>
        <div className="app-header__end">
          {lockActions ? <IconButton className="app-header__lock" icon="lock" label={t('common.lock.action_hint')} onClick={() => lockActions.lock('manual')} /> : null}
          <Menu
            label={`${t('shell.user.menu')} : ${user.full_name}`}
            items={userMenu}
            trigger={
              <span className="app-user">
                <span className="app-user__avatar" aria-hidden="true">
                  {initials(user.full_name)}
                </span>
                <span className="app-user__name bv-truncate">{user.full_name}</span>
                <Icon name="chevron-down" size={16} />
              </span>
            }
          />
        </div>
      </header>

      <div className="app-body">
        <aside className="app-sidebar">
          <NavList sections={sections} />
        </aside>
        <main id="app-main" className="app-main" ref={mainRef} tabIndex={-1}>
          <div className="app-content">
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title={agency.trade_name} side="start" size="sm">
        <NavList sections={sections} onNavigate={() => setDrawerOpen(false)} />
      </Drawer>
      <ScrollRestoration />
    </div>
  );
}
