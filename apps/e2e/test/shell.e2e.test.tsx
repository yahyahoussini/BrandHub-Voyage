// The shell every agency user works in, proven on the real application and the real server: signing in and out,
// the navigation a role gets, the language, the profile, and the states that replace the whole application.
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  cookiesForApi,
  createAgency,
  field,
  findField,
  findToast,
  openApp,
  pickLanguage,
  refusedByServer,
  requests,
  signInAs,
  startServer,
  type AgencyUser,
  type OpenedApp,
  type StandardRole,
} from '../src/harness';

async function signInWithForm(app: OpenedApp, email: string, password: string): Promise<void> {
  await app.findByRole('heading', { name: 'Connexion' });
  const emailBox = field(app, 'Adresse e-mail');
  const passwordBox = field(app, 'Mot de passe');
  await app.user.clear(emailBox);
  await app.user.type(emailBox, email);
  await app.user.clear(passwordBox);
  await app.user.type(passwordBox, password);
  await app.user.click(app.getByRole('button', { name: 'Se connecter' }));
}

/** The shell is up for this person: header with their menu, and the main navigation. */
async function shellFor(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.findByRole('button', { name: `Mon compte : ${user.fullName}` });
  await app.settle();
}

/** The blue header of the shell (a page's own title block is a <header> too, so the role alone does not tell). */
function shellHeader(): HTMLElement | null {
  return document.querySelector<HTMLElement>('header.app-header');
}

function mainNavigation(app: OpenedApp): HTMLElement {
  return app.getByRole('navigation', { name: 'Navigation principale' });
}

function navEntries(app: OpenedApp): Array<{ label: string; href: string }> {
  return within(mainNavigation(app))
    .getAllByRole('link')
    .map((link) => ({ label: (link.textContent ?? '').trim(), href: link.getAttribute('href') ?? '' }));
}

async function openUserMenu(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.user.click(app.getByRole('button', { name: `Mon compte : ${user.fullName}` }));
  await app.findByRole('menu');
}

describe('signing in', () => {
  it('refuses a wrong password in words and opens nothing', async () => {
    const agency = await createAgency();
    const app = await openApp('/');
    await signInWithForm(app, agency.owner.email, 'pas-le-bon-mot-de-passe');

    const alert = await app.findByRole('alert');
    expect(alert.textContent).toContain('E-mail ou mot de passe incorrect.');
    expect(app.currentPath()).toBe('/sign-in');
    expect(app.queryByRole('navigation')).toBeNull();
    // The form is ready for another try, with the password selected for retyping.
    expect(field(app, 'Adresse e-mail').value).toBe(agency.owner.email);
    expect(app.getByRole('button', { name: 'Se connecter' }).hasAttribute('disabled')).toBe(false);

    const attempts = requests().filter((exchange) => exchange.path === '/api/auth/login');
    expect(attempts.map((exchange) => exchange.status)).toEqual([401]);
    // No session was opened by the failed try: a reload is still the sign-in page.
    expect(cookiesForApi()).toBe('');
    await app.reload();
    await app.findByRole('heading', { name: 'Connexion' });

    // An address that does not exist is answered with the same words: nothing tells which emails have an account.
    await signInWithForm(app, 'personne@example.test', 'pas-le-bon-mot-de-passe');
    expect((await app.findByRole('alert')).textContent).toContain('E-mail ou mot de passe incorrect.');
  });

  it('asks for what is missing before calling the server', async () => {
    await createAgency();
    const app = await openApp('/sign-in');
    await app.findByRole('heading', { name: 'Connexion' });
    await app.user.click(app.getByRole('button', { name: 'Se connecter' }));
    await app.findByText('Saisissez votre adresse e-mail.');
    expect(app.getByText('Saisissez votre mot de passe.')).toBeTruthy();
    await app.user.type(field(app, 'Adresse e-mail'), 'pas une adresse');
    await app.user.click(app.getByRole('button', { name: 'Se connecter' }));
    await app.findByText('Cette adresse e-mail ne semble pas valide.');
    expect(requests().some((exchange) => exchange.path === '/api/auth/login')).toBe(false);
  });

  it('lands on the home page with the right password', async () => {
    const agency = await createAgency({ tradeName: 'Atlas Voyages Essai' });
    const app = await openApp('/');
    await app.findByRole('heading', { name: 'Connexion' });
    expect(app.currentPath()).toBe('/sign-in');
    await waitFor(() => expect(document.title).toBe('Connexion · BrandHub Voyage'));

    await signInWithForm(app, agency.owner.email, agency.owner.password);
    await shellFor(app, agency.owner);

    expect(app.currentPath()).toBe('/');
    expect(within(shellHeader() as HTMLElement).getByText('Atlas Voyages Essai')).toBeTruthy();
    // The first entry of the navigation is the home page, and it is the one marked as open.
    const home = within(mainNavigation(app)).getAllByRole('link')[0] as HTMLElement;
    expect(home.getAttribute('href')).toBe('/');
    expect(home.getAttribute('aria-current')).toBe('page');
    expect(within(app.getByRole('main')).getByRole('heading', { level: 1 })).toBeTruthy();
    expect(app.queryByText('Page introuvable')).toBeNull();
    expect(app.queryByText('Accès refusé')).toBeNull();

    // The only "no" of the whole visit is the first question, asked before anyone was signed in.
    expect(refusedByServer().map((exchange) => `${exchange.method} ${exchange.path} ${exchange.status}`)).toEqual(['GET /api/auth/me 401']);
    // The session is a cookie the page cannot read.
    expect(document.cookie).toBe('');
    expect(cookiesForApi()).toMatch(/^vsid=/);
  });

  it('brings the person back to the address they had asked for', async () => {
    const agency = await createAgency();
    const app = await openApp('/profile');
    await app.findByRole('heading', { name: 'Connexion' });
    expect(app.currentPath()).toBe('/sign-in?next=%2Fprofile');
    await signInWithForm(app, agency.owner.email, agency.owner.password);
    await app.findByRole('heading', { name: 'Mon profil' });
    expect(app.currentPath()).toBe('/profile');
  });
});

describe('the navigation', () => {
  it('shows each role only sections it may open', async () => {
    const agency = await createAgency();
    const seen = new Map<StandardRole, string[]>();
    // Every entry that does not keep its promise, for every role, so one run names them all.
    const broken: string[] = [];

    for (const role of ['owner', 'viewer', 'cashier', 'guide'] as const) {
      const user = await agency.signInAs(role);
      const app = await openApp('/');
      await shellFor(app, user);
      const entries = navEntries(app);
      expect(entries[0]?.href, `${role}: the navigation starts with the home page`).toBe('/');
      seen.set(role, entries.map((entry) => entry.href));

      for (const entry of entries) {
        const before = requests().length;
        const link = within(mainNavigation(app))
          .getAllByRole('link')
          .find((candidate) => candidate.getAttribute('href') === entry.href) as HTMLElement;
        await app.user.click(link);
        await app.settle();
        const where = `${role} → "${entry.label}" (${entry.href})`;
        // An entry is a promise: the page behind it exists, opens for this role, and loads what it shows.
        if (!app.currentPath().startsWith(entry.href)) broken.push(`${where}: ended on ${app.currentPath()}`);
        for (const sentence of ['Accès refusé', 'Page introuvable', 'Une erreur est survenue', 'Impossible de charger les données']) {
          if (app.queryByText(sentence)) broken.push(`${where}: the page says "${sentence}"`);
        }
        for (const exchange of requests().slice(before)) {
          // A new agency has no exchange rate yet: the endpoint answers 404 by contract and the page says "no rate".
          if (exchange.status === 404 && exchange.path.startsWith('/api/fx-rates/latest')) continue;
          if (exchange.status >= 400) broken.push(`${where}: ${exchange.method} ${exchange.path} → ${exchange.status}`);
        }
      }
      app.close();
    }
    expect(broken).toEqual([]);

    // Nobody is offered a section the owner (every permission) is not offered.
    const owner = seen.get('owner') ?? [];
    for (const [role, hrefs] of seen) {
      for (const href of hrefs) expect(owner, `${role} sees ${href}, the owner does not`).toContain(href);
    }
  });

  it('answers an unknown address inside the shell', async () => {
    const { user } = await signInAs('viewer');
    const app = await openApp('/une/adresse/qui/n-existe/pas');
    await shellFor(app, user);
    expect(app.getByText('Page introuvable')).toBeTruthy();
    await app.user.click(app.getByRole('link', { name: "Retour à l'accueil" }));
    await app.settle();
    expect(app.currentPath()).toBe('/');
    expect(app.queryByText('Page introuvable')).toBeNull();
  });
});

describe('the language', () => {
  it('turns the page right-to-left in Arabic, saves the choice and keeps it over a reload', async () => {
    const { agency, user } = await signInAs('owner');
    const app = await openApp('/');
    await shellFor(app, user);
    expect(document.documentElement.lang).toBe('fr');
    expect(document.documentElement.dir).toBe('ltr');

    await pickLanguage(app, 'ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(app.getByRole('navigation', { name: 'التنقل الرئيسي' })).toBeTruthy();
    expect(app.getByRole('button', { name: `حسابي : ${user.fullName}` })).toBeTruthy();
    expect(app.queryByRole('navigation', { name: 'Navigation principale' })).toBeNull();

    // Saved to the profile, not only remembered by this browser.
    const saved = requests().filter((exchange) => exchange.method === 'PATCH' && exchange.path === '/api/auth/me');
    expect(saved.map((exchange) => [exchange.requestBody, exchange.status])).toEqual([[{ locale: 'ar' }, 200]]);
    expect(await agency.tenant((db) => db.scalar('SELECT locale FROM app_user WHERE id = $1', [user.userId]))).toBe('ar');

    await app.reload();
    await app.findByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(document.documentElement.dir).toBe('rtl');

    // On a device that remembers nothing, the profile decides once it is known.
    window.localStorage.clear();
    await app.reload();
    await app.findByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');

    // And back: French is left-to-right again.
    await pickLanguage(app, 'fr');
    expect(document.documentElement.dir).toBe('ltr');
    expect(app.getByRole('navigation', { name: 'Navigation principale' })).toBeTruthy();
  });

  it('carries a language picked on the sign-in page into the profile', async () => {
    const agency = await createAgency();
    const app = await openApp('/');
    await app.findByRole('heading', { name: 'Connexion' });
    await pickLanguage(app, 'ar');
    await app.findByRole('heading', { name: 'تسجيل الدخول' });
    expect(document.documentElement.dir).toBe('rtl');

    await app.user.type(field(app, 'البريد الإلكتروني'), agency.owner.email);
    await app.user.type(field(app, 'كلمة المرور'), agency.owner.password);
    await app.user.click(app.getByRole('button', { name: 'دخول' }));
    await app.findByRole('navigation', { name: 'التنقل الرئيسي' });
    await app.settle();
    expect(document.documentElement.dir).toBe('rtl');
    expect(await agency.tenant((db) => db.scalar('SELECT locale FROM app_user WHERE id = $1', [agency.owner.userId]))).toBe('ar');
  });
});

describe('the profile', () => {
  it('saves a new name and phone number', async () => {
    const { agency, user } = await signInAs('sales_agent');
    const app = await openApp('/profile');
    await shellFor(app, user);
    const name = await findField(app, 'Nom complet');
    const phone = field(app, 'Téléphone');
    expect(name.value).toBe(user.fullName);
    expect(phone.disabled).toBe(false);
    expect(app.getByText(user.email)).toBeTruthy();

    // A name too short is refused on the spot, in words, without a request.
    const before = requests().length;
    await app.user.clear(name);
    await app.user.type(name, 'S');
    await app.user.click(app.getByRole('button', { name: 'Enregistrer' }));
    await app.findByText('Le nom doit contenir entre 2 et 120 caractères.');
    expect(requests().length).toBe(before);

    await app.user.clear(name);
    await app.user.type(name, 'Salma Bennani');
    await app.user.type(phone, '0661 23 45 67');
    await app.user.click(app.getByRole('button', { name: 'Enregistrer' }));
    await findToast('Modifications enregistrées', { tone: 'ok' });

    // The header follows at once, the database holds it, and a reload shows it again.
    expect(app.getByRole('button', { name: 'Mon compte : Salma Bennani' })).toBeTruthy();
    expect(await agency.tenant((db) => db.one('SELECT full_name, phone FROM app_user WHERE id = $1', [user.userId]))).toEqual({ full_name: 'Salma Bennani', phone: '0661 23 45 67' });
    await app.reload();
    await shellFor(app, { fullName: 'Salma Bennani' });
    expect((await findField(app, 'Nom complet')).value).toBe('Salma Bennani');
    expect(field(app, 'Téléphone').value).toBe('0661 23 45 67');
  });
});

describe('signing out', () => {
  it('returns to the sign-in page and ends the session on the server', async () => {
    const { user } = await signInAs('cashier');
    const app = await openApp('/profile');
    await shellFor(app, user);
    const session = cookiesForApi();
    expect(session).toMatch(/^vsid=/);

    await openUserMenu(app, user);
    await app.user.click(app.getByRole('menuitem', { name: 'Se déconnecter' }));
    await app.findByRole('heading', { name: 'Connexion' });
    expect(app.getByText('Vous êtes déconnecté.')).toBeTruthy();
    // After a deliberate sign-out the next person starts at the first page, not where this one was.
    expect(app.currentPath()).toBe('/sign-in');
    expect(app.queryByRole('navigation')).toBeNull();
    expect(cookiesForApi()).toBe('');

    // The cookie is not just forgotten by the browser: the server no longer accepts it.
    const replay = await (await startServer()).inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: session } });
    expect(replay.statusCode).toBe(401);

    await app.goto('/profile');
    await app.findByRole('heading', { name: 'Connexion' });
    await app.reload();
    await app.findByRole('heading', { name: 'Connexion' });
    expect(app.queryByText('Mon profil')).toBeNull();
  });
});

describe('a password chosen by somebody else', () => {
  it('blocks everything until it is replaced', async () => {
    const agency = await createAgency();
    const user = await agency.user('sales_agent');
    await agency.requirePasswordChange(user.userId);
    const app = await openApp('/');
    await signInWithForm(app, user.email, user.password);

    const forced = async (): Promise<void> => {
      await app.findByRole('heading', { name: 'Choisissez un nouveau mot de passe' });
      await app.settle();
      expect(app.queryByRole('navigation')).toBeNull();
      expect(shellHeader()).toBeNull();
      expect(app.queryByText('Mon profil')).toBeNull();
    };
    await forced();
    for (const address of ['/profile', '/change-password', '/print/receipts/1', '/une/autre/adresse']) {
      await app.goto(address);
      await forced();
    }
    await app.reload();
    await forced();

    const submit = (): Promise<void> => app.user.click(app.getByRole('button', { name: 'Changer le mot de passe' }));
    const fill = async (current: string, next: string, confirm: string): Promise<void> => {
      for (const [label, value] of [
        ['Mot de passe actuel', current],
        ['Nouveau mot de passe', next],
        ['Confirmer le nouveau mot de passe', confirm],
      ] as const) {
        const box = field(app, label);
        await app.user.clear(box);
        await app.user.type(box, value);
      }
    };
    const changes = (): number => requests().filter((exchange) => exchange.path === '/api/auth/change-password').length;

    // Said on the spot, without a request: too short, not repeated the same.
    await fill(user.password, 'court', 'court');
    await submit();
    await app.findByText('Le mot de passe doit contenir au moins 10 caractères.');
    await fill(user.password, 'nouveau-secret-2027', 'nouveau-secret-2028');
    await submit();
    await app.findByText('Les deux mots de passe ne sont pas identiques.');
    expect(changes()).toBe(0);

    // Said by the server: the current password is not the right one.
    await fill('pas-le-mot-de-passe-actuel', 'nouveau-secret-2027', 'nouveau-secret-2027');
    await submit();
    await app.findByText('Le mot de passe actuel est incorrect.');
    await forced();

    await fill(user.password, 'nouveau-secret-2027', 'nouveau-secret-2027');
    await submit();
    await findToast('Mot de passe modifié', { tone: 'ok' });
    // The application opens where the person was.
    await shellFor(app, user);
    expect(app.currentPath()).toBe('/une/autre/adresse');
    expect(await agency.tenant((db) => db.scalar('SELECT must_change_password FROM app_user WHERE id = $1', [user.userId]))).toBe(false);

    // The old password is dead, the new one signs in, and nothing is forced any more.
    await openUserMenu(app, user);
    await app.user.click(app.getByRole('menuitem', { name: 'Se déconnecter' }));
    await signInWithForm(app, user.email, user.password);
    expect((await app.findByRole('alert')).textContent).toContain('E-mail ou mot de passe incorrect.');
    await signInWithForm(app, user.email, 'nouveau-secret-2027');
    await shellFor(app, user);
    expect(app.queryByText('Choisissez un nouveau mot de passe')).toBeNull();
  });
});

describe('a suspended agency', () => {
  it('sees the explanation page instead of the application', async () => {
    const { agency, user } = await signInAs('owner');
    const app = await openApp('/');
    await shellFor(app, user);

    const explained = async (): Promise<void> => {
      await app.findByText("Compte de l'agence suspendu");
      await app.settle();
      expect(app.getByText(/Vos données sont conservées\. Pour rétablir l'accès, le responsable de l'agence doit contacter BrandHub\./)).toBeTruthy();
      expect(app.queryByRole('navigation')).toBeNull();
      expect(shellHeader()).toBeNull();
    };

    // BrandHub suspends the account while the person works: the next thing they open is answered by the explanation.
    await agency.setStatus('suspended');
    await openUserMenu(app, user);
    await app.user.click(app.getByRole('menuitem', { name: 'Mon profil' }));
    await explained();
    expect(refusedByServer().at(-1)).toMatchObject({ status: 403, responseBody: { error: { code: 'agency_suspended' } } });

    await app.reload();
    await explained();

    // "Revenir à la connexion" leads to the form; signing in again is answered the same way.
    await app.user.click(app.getByRole('button', { name: 'Revenir à la connexion' }));
    await signInWithForm(app, user.email, user.password);
    await explained();
    expect(cookiesForApi()).toBe('');

    // Once BrandHub restores the account, the same person gets in again.
    await agency.setStatus('active');
    await app.user.click(app.getByRole('button', { name: 'Revenir à la connexion' }));
    await signInWithForm(app, user.email, user.password);
    await shellFor(app, user);
    expect(app.queryByText("Compte de l'agence suspendu")).toBeNull();
  });

  it('is told when the account is closed', async () => {
    const { agency, user } = await signInAs('director');
    await agency.setStatus('closed');
    const app = await openApp('/');
    await app.findByText("Compte de l'agence clôturé");
    expect(app.getByText('Le compte de votre agence est clôturé. Pour toute question, contactez BrandHub.')).toBeTruthy();
    expect(app.queryByText(user.fullName)).toBeNull();
    expect(app.queryByRole('navigation')).toBeNull();
  });
});
