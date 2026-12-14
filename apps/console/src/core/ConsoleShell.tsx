// The frame around every screen: the dark header (BrandHub mark, "Back office" label, account menu), the
// navigation (a side column from 960px, a drawer below) with the sign-out button, and the page.
import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router-dom';
import { AppLink, Button, Drawer, Icon, IconButton, LANGS, LANG_NAMES, Menu, Skeleton, useI18n, type MenuItem } from '@voyage/ui';
import { BrandMark } from './BrandMark';
import { NAV_ITEMS } from './nav';
import { useSession, useSessionLockActions } from './session';

const WIDE = '(min-width: 960px)';

function initials(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return '';
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  return [first, last].map((word) => (word ? (Array.from(word)[0] ?? '') : '')).join('').toLocaleUpperCase();
}

function NavList({ onNavigate, onSignOut }: { onNavigate?: () => void; onSignOut: () => void }) {
  const { t } = useI18n();
  return (
    <nav className="con-nav" aria-label={t('console.nav.label')}>
      <ul className="con-nav__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.to === '/'} className="con-nav__link" onClick={onNavigate}>
              <Icon name={item.icon} size={20} />
              <span className="bv-truncate">{t(item.label)}</span>
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="con-nav__foot">
        <Button variant="ghost" icon="sign-out" block onClick={onSignOut}>
          {t('console.user.sign_out')}
        </Button>
      </div>
    </nav>
  );
}

function PageLoading() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t('common.loading')}>
      <Skeleton variant="block" height={40} width="40%" />
      <div className="con-loading__body">
        <Skeleton lines={4} />
      </div>
    </div>
  );
}

export function ConsoleShell() {
  const { t, lang, setLang } = useI18n();
  const { admin, signOut } = useSession();
  const lockActions = useSessionLockActions();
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

  // The drawer belongs to narrow screens: a wider window brings the side column back.
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const onChange = () => {
      if (wide.matches) setDrawerOpen(false);
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);

  const leave = () => void signOut();

  const userMenu: MenuItem[] = [
    { type: 'heading', label: admin.email },
    { id: 'account', label: t('console.user.account'), icon: 'shield-check', to: '/account' },
    { type: 'separator' },
    { type: 'heading', label: t('common.language') },
    ...LANGS.map((value): MenuItem => ({ id: `lang-${value}`, label: LANG_NAMES[value], checked: value === lang, onSelect: () => setLang(value) })),
    { type: 'separator' },
    ...(lockActions ? [{ id: 'lock', label: t('common.lock.action'), icon: 'lock', onSelect: () => lockActions.lock('manual') } satisfies MenuItem] : []),
    { id: 'sign-out', label: t('console.user.sign_out'), icon: 'sign-out', onSelect: leave },
  ];

  return (
    <div className="con">
      <a className="con-skip" href="#con-main">
        {t('common.skip_to_content')}
      </a>
      <header className="con-header bv-on-brand">
        <IconButton className="con-header__burger" icon="menu" label={t('console.nav.open')} aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)} />
        <AppLink to="/" className="con-header__brand" aria-label={`BrandHub Voyage, ${t('console.brand.label')}, ${t('console.nav.overview')}`}>
          <BrandMark height={24} />
        </AppLink>
        <div className="con-header__end">
          {lockActions ? <IconButton className="con-header__lock" icon="lock" label={t('common.lock.action_hint')} onClick={() => lockActions.lock('manual')} /> : null}
          <Menu
            label={`${t('console.user.menu')} : ${admin.full_name}`}
            items={userMenu}
            trigger={
              <span className="con-user">
                <span className="con-user__avatar" aria-hidden="true">
                  {initials(admin.full_name)}
                </span>
                <span className="con-user__name bv-truncate">{admin.full_name}</span>
                <Icon name="chevron-down" size={16} />
              </span>
            }
          />
        </div>
      </header>

      <div className="con-body">
        <aside className="con-sidebar">
          <NavList onSignOut={leave} />
        </aside>
        <main id="con-main" className="con-main" ref={mainRef} tabIndex={-1}>
          <div className="con-content">
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title={t('console.brand.label')} side="start" size="sm">
        <NavList onNavigate={() => setDrawerOpen(false)} onSignOut={leave} />
      </Drawer>
      <ScrollRestoration />
    </div>
  );
}
