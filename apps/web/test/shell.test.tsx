// The shell drawn on the server renderer around a given session and two made-up modules: what an anonymous
// visitor, a signed-in user with few permissions and a user who must replace a password get to see.
// Redirects happen in effects and are not visible here; safeNext() covers their target.
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type Lang } from '@voyage/ui';
import { AuthContext, allows, type AuthContextValue, type AuthState, type Me } from '../src/core/auth';
import { safeNext } from '../src/core/guards';
import { isPublicAddress, moduleDictionaries } from '../src/core/registry';
import * as registry from '../src/core/registry';
import { RouterLink, appRoutes } from '../src/core/routes';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';

// Stands in for what import.meta.glob finds in src/modules: a catalogue-like module and a money-like one.
vi.mock('../src/core/registry', async () => {
  const { createElement } = await import('react');
  const { defineModule } = await import('../src/core/module');
  const { isAmong, publicRoutesOf } = await import('../src/core/public');
  const guides = defineModule({
    id: 'guides',
    nav: [{ to: '/guides', label: 'guides.nav', icon: 'user-check', permission: 'catalogue.read', group: 'catalogue', order: 40 }],
    routes: [
      { path: 'guides', element: createElement('p', null, 'LISTE DES ACCOMPAGNATEURS'), permission: 'catalogue.read' },
      { path: 'guides/new', element: createElement('p', null, 'NOUVEL ACCOMPAGNATEUR'), permission: 'catalogue.write' },
    ],
    printRoutes: [{ path: 'guides/:id/card', element: createElement('p', null, 'FICHE IMPRIMABLE'), permission: 'catalogue.read' }],
    publicRoutes: [
      { path: 'avis/:token', element: createElement('p', null, 'FORMULAIRE PUBLIC') },
      // None of these may ever open: each would hand a part of the application to people who are not signed in.
      { path: '*', element: createElement('p', null, 'PAGE VOLÉE') },
      { path: ':anything', element: createElement('p', null, 'PAGE VOLÉE') },
      { path: '/', element: createElement('p', null, 'PAGE VOLÉE') },
      { path: 'sign-in', element: createElement('p', null, 'PAGE VOLÉE') },
      { path: 'print/guides/:id/card', element: createElement('p', null, 'PAGE VOLÉE') },
      { path: 'profile', element: createElement('p', null, 'PAGE VOLÉE') },
    ],
    i18n: { fr: { 'guides.nav': 'Accompagnateurs' }, ar: { 'guides.nav': 'المرافقون' }, en: { 'guides.nav': 'Guides' } },
  });
  const cash = defineModule({
    id: 'cash',
    nav: [
      { to: '/payments', label: 'cash.nav.payments', icon: 'payment', permission: ['payments.read', 'payments.collect'], group: 'money', order: 10 },
      { to: '/help', label: 'cash.nav.help', icon: 'help', group: 'money', order: 90 },
    ],
    routes: [{ path: 'payments', element: createElement('p', null, 'ENCAISSEMENTS'), permission: ['payments.read', 'payments.collect'] }],
    i18n: { fr: { 'cash.nav.payments': 'Encaissements', 'cash.nav.help': 'Aide caisse' } },
  });
  const modules = [cash, guides];
  // The refused pages are reported on the console, once: that report is expected here.
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const open = publicRoutesOf(modules);
  const refused = quiet.mock.calls.length;
  quiet.mockRestore();
  return {
    refusedPublicPages: refused,
    modules,
    moduleDictionaries: modules.flatMap((module) => (module.i18n ? [module.i18n] : [])),
    moduleNavItems: modules.flatMap((module) => module.nav ?? []),
    homeModule: undefined,
    shellRoutes: modules.flatMap((module) => module.routes ?? []),
    hasModuleHome: false,
    printRoutes: modules.flatMap((module) => module.printRoutes ?? []),
    publicRoutes: open,
    isPublicAddress: (pathname: string) => isAmong(open, pathname),
  };
});

function session(permissions: Permission[], user: Partial<Me['user']> = {}): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false, ...user },
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
      permissions,
      branch_ids: null,
      branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
      server_time: '2027-01-05T10:00:00.000Z',
    },
  };
}

const ANONYMOUS: AuthState = { status: 'anonymous', reason: 'none' };

function draw(path: string, state: AuthState, lang: Lang = 'fr'): string {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state, signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, ...moduleDictionaries]}>
          <KitProvider link={RouterLink}>
            <RouterProvider router={router} />
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('sign-in', () => {
  it('draws the form, in the three languages', () => {
    const html = draw('/sign-in', ANONYMOUS);
    expect(html).toContain('Connexion');
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.some((input) => input.includes('type="email"') && input.includes('autoComplete="username"') && input.includes('dir="ltr"'))).toBe(true);
    expect(inputs.some((input) => input.includes('type="password"') && input.includes('autoComplete="current-password"'))).toBe(true);
    expect(html).toContain('Français');
    expect(html).toContain('العربية');
    expect(html).toContain('English');
    expect(html).not.toContain('app-header');
    expect(draw('/sign-in', ANONYMOUS, 'ar')).toContain('تسجيل الدخول');
    expect(draw('/sign-in', ANONYMOUS, 'en')).toContain('Sign in');
  });

  it('says why the person is back on it', () => {
    expect(draw('/sign-in', { status: 'anonymous', reason: 'expired' })).toContain('Votre session a expiré');
    expect(draw('/sign-in', { status: 'anonymous', reason: 'signed_out' })).toContain('Vous êtes déconnecté');
    expect(draw('/sign-in', ANONYMOUS)).not.toContain('Votre session a expiré');
  });

  it('only returns to addresses of this application', () => {
    expect(safeNext('/bookings/12?tab=payments#top')).toBe('/bookings/12?tab=payments#top');
    expect(safeNext(null)).toBe('/');
    expect(safeNext('')).toBe('/');
    expect(safeNext('//evil.example/x')).toBe('/');
    expect(safeNext('https://evil.example/x')).toBe('/');
    expect(safeNext('/\\evil.example')).toBe('/');
    expect(safeNext('/sign-in?next=/x')).toBe('/');
  });
});

describe('without a session', () => {
  it('shows nothing of the application', () => {
    for (const path of ['/', '/guides', '/profile', '/print/guides/1/card']) {
      const html = draw(path, ANONYMOUS);
      expect(html, path).not.toContain('app-header');
      expect(html, path).not.toContain('LISTE DES ACCOMPAGNATEURS');
      expect(html, path).not.toContain('FICHE IMPRIMABLE');
    }
  });
});

describe('a page open to anyone', () => {
  it('opens without a session and without the shell, whoever looks', () => {
    for (const state of [ANONYMOUS, session(['catalogue.read']), session([], { must_change_password: true })]) {
      const html = draw('/avis/abc123', state);
      expect(html).toContain('FORMULAIRE PUBLIC');
      expect(html).not.toContain('app-header');
    }
  });

  it('opens nothing else: a module cannot declare the application itself as public', () => {
    expect((registry as unknown as { refusedPublicPages: number }).refusedPublicPages).toBe(6);
    for (const path of ['/', '/guides', '/profile', '/print/guides/1/card', '/sign-in', '/anything', '/avis', '/avis/abc123/more']) {
      const html = draw(path, ANONYMOUS);
      expect(html, path).not.toContain('PAGE VOLÉE');
      expect(html, path).not.toContain('FORMULAIRE PUBLIC');
      expect(html, path).not.toContain('LISTE DES ACCOMPAGNATEURS');
    }
    expect(draw('/sign-in', ANONYMOUS)).toContain('Connexion');
  });

  it('is recognised by its first word only', () => {
    expect(isPublicAddress('/avis/abc123')).toBe(true);
    expect(isPublicAddress('/avis')).toBe(true);
    for (const path of ['/', '/guides', '/sign-in', '/print/guides/1/card', '/profile', '/anything']) expect(isPublicAddress(path), path).toBe(false);
  });
});

describe('the shell for a signed-in user', () => {
  const reader = session(['catalogue.read']);

  it('draws the header, the agency and the user', () => {
    const html = draw('/', reader);
    expect(html).toContain('app-header');
    expect(html).toContain('Atlas Voyages Essai');
    expect(html).toContain('Salma Bennani');
    expect(html).toContain('>SB<');
    expect(html).toContain('href="#app-main"');
    expect(html).toMatch(/<main[^>]* id="app-main"/);
    expect(html).toContain('Bonjour Salma Bennani');
  });

  it('builds the navigation from the modules and the permissions', () => {
    const html = draw('/', reader);
    const nav = /<aside[^>]*>(.*?)<\/aside>/s.exec(html)?.[1] ?? '';
    expect(nav).toContain('Accueil');
    expect(nav).toContain('Accompagnateurs');
    expect(nav).toContain('href="/guides"');
    // No permission asked: every signed-in user sees it. A permission the user lacks: left out.
    expect(nav).toContain('Aide caisse');
    expect(nav).not.toContain('Encaissements');
    // Groups come in the fixed order (money before catalogue), each under its heading.
    expect(nav.indexOf('Caisse et finances')).toBeGreaterThan(-1);
    expect(nav.indexOf('Caisse et finances')).toBeLessThan(nav.indexOf('Catalogue'));
    expect(nav).toMatch(/<a[^>]* aria-current="page"[^>]* href="\/"|<a[^>]* href="\/"[^>]* aria-current="page"/);

    const cashier = /<aside[^>]*>(.*?)<\/aside>/s.exec(draw('/', session(['payments.collect'])))?.[1] ?? '';
    expect(cashier).toContain('Encaissements');
    expect(cashier).not.toContain('Accompagnateurs');
  });

  it('marks the open section', () => {
    const nav = /<aside[^>]*>(.*?)<\/aside>/s.exec(draw('/guides', reader))?.[1] ?? '';
    expect(nav).toMatch(/<a[^>]*href="\/guides"[^>]*>/);
    const current = /<a[^>]*aria-current="page"[^>]*>/.exec(nav)?.[0] ?? '';
    expect(current).toContain('href="/guides"');
  });

  it('opens a module page only with its permission', () => {
    expect(draw('/guides', reader)).toContain('LISTE DES ACCOMPAGNATEURS');
    const refused = draw('/guides/new', reader);
    expect(refused).toContain('Accès refusé');
    expect(refused).not.toContain('NOUVEL ACCOMPAGNATEUR');
    expect(refused).toContain('app-header');
    expect(draw('/guides/new', session(['catalogue.read', 'catalogue.write']))).toContain('NOUVEL ACCOMPAGNATEUR');
    expect(draw('/payments', reader)).toContain('Accès refusé');
    expect(draw('/payments', session(['payments.read']))).toContain('ENCAISSEMENTS');
  });

  it('answers unknown addresses inside the shell', () => {
    const html = draw('/nowhere/at/all', reader);
    expect(html).toContain('Page introuvable');
    expect(html).toContain('app-header');
  });

  it('draws the profile and the password form', () => {
    const profile = draw('/profile', reader);
    expect(profile).toContain('Mon profil');
    expect((profile.match(/<input[^>]*>/g) ?? []).some((input) => input.includes('name="full_name"') && input.includes('value="Salma Bennani"'))).toBe(true);
    expect(profile).toContain('salma.bennani@example.test');
    expect(profile).toContain('Casablanca Maârif');
    const password = draw('/change-password', reader);
    expect(password).toContain('Mot de passe actuel');
    expect((password.match(/autoComplete="new-password"/g) ?? []).length).toBe(2);
  });

  it('draws print pages without the shell, behind the same guards', () => {
    const html = draw('/print/guides/7/card', reader);
    expect(html).toContain('FICHE IMPRIMABLE');
    expect(html).not.toContain('app-header');
    expect(draw('/print/guides/7/card', session([]))).toContain('Accès refusé');
    expect(draw('/print/unknown', reader)).toContain('Page introuvable');
  });

  it('speaks Arabic and English', () => {
    const arabic = draw('/', reader, 'ar');
    expect(arabic).toContain('الرئيسية');
    expect(arabic).toContain('المرافقون');
    expect(arabic).toContain('مرحبًا Salma Bennani');
    const english = draw('/', reader, 'en');
    expect(english).toContain('Guides');
    // A module that gave French only is still readable.
    expect(english).toContain('Aide caisse');
  });
});

describe('a password to replace', () => {
  it('shows only the password form until it is done', () => {
    const state = session(['catalogue.read'], { must_change_password: true });
    for (const path of ['/', '/guides', '/print/guides/1/card']) {
      const html = draw(path, state);
      expect(html, path).toContain('Choisissez un nouveau mot de passe');
      expect(html, path).not.toContain('app-header');
      expect(html, path).not.toContain('LISTE DES ACCOMPAGNATEURS');
      expect(html, path).not.toContain('FICHE IMPRIMABLE');
    }
  });
});

describe('permission rules and texts', () => {
  it('reads a rule as one permission, any of a list, or none asked', () => {
    const held = new Set<Permission>(['catalogue.read']);
    expect(allows(held, 'catalogue.read')).toBe(true);
    expect(allows(held, 'catalogue.write')).toBe(false);
    expect(allows(held, ['catalogue.write', 'catalogue.read'])).toBe(true);
    expect(allows(held, ['payments.read', 'payments.collect'])).toBe(false);
    expect(allows(held, undefined)).toBe(true);
    expect(allows(held, [])).toBe(true);
  });

  it('has every shell text in the three languages', () => {
    const keys = Object.keys(SHELL_DICTIONARY.fr);
    expect(keys.length).toBeGreaterThan(60);
    for (const key of keys) {
      expect(SHELL_DICTIONARY.ar[key], `ar ${key}`).toBeTruthy();
      expect(SHELL_DICTIONARY.en[key], `en ${key}`).toBeTruthy();
    }
  });
});
