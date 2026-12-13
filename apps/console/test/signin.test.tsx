// @vitest-environment jsdom
// First run, sign-in with the authenticator code, enrolment, and the temporary password that has to be replaced:
// the real pages and guard against the fake /console-api.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, field, fieldMessage, prepareBrowser, startApp } from './app';
import { FakeServer, SETUP_CODE, TOTP_OK } from './fake-server';

let server: FakeServer;

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
});
afterEach(closeBrowser);

const PASSWORD = 'un-mot-de-passe-solide';

async function typeCredentials(user: ReturnType<typeof startApp>['user'], email: string, password: string) {
  await user.type(await screen.findByLabelText(/^Adresse e-mail/), email);
  await user.type(field('Mot de passe'), password);
  await user.click(screen.getByRole('button', { name: 'Se connecter' }));
}

describe('first run', () => {
  it('creates the first administrator with the setup code, then signs in and links an authenticator', async () => {
    const { user } = startApp(server);

    expect(await screen.findByRole('heading', { name: 'Premier administrateur' })).toBeTruthy();
    // The server's password rule is written under the field before anything is typed.
    expect(fieldMessage(field('Mot de passe'))).toContain('10');

    await user.type(field("Code d'installation"), 'pas-le-bon-code');
    await user.type(field('Adresse e-mail'), 'Nadia.Berrada@brandhub.test');
    await user.type(field('Nom complet'), 'Nadia Berrada');
    await user.type(field('Mot de passe'), 'court');
    await user.type(field('Confirmer le mot de passe'), 'court');
    await user.click(screen.getByRole('button', { name: "Créer l'administrateur" }));
    // Checked on the page first: nothing is sent with a password the server would refuse.
    expect(fieldMessage(field('Mot de passe'))).toContain('10 caractères');
    expect(server.callsTo('POST', '/auth/setup')).toHaveLength(0);

    await user.clear(field('Mot de passe'));
    await user.type(field('Mot de passe'), PASSWORD);
    await user.clear(field('Confirmer le mot de passe'));
    await user.type(field('Confirmer le mot de passe'), PASSWORD);
    await user.click(screen.getByRole('button', { name: "Créer l'administrateur" }));
    await waitFor(() => expect(fieldMessage(field("Code d'installation"))).toBe("Ce code d'installation n'est pas le bon."));
    expect(server.admins).toHaveLength(0);

    await user.clear(field("Code d'installation"));
    await user.type(field("Code d'installation"), SETUP_CODE);
    await user.click(screen.getByRole('button', { name: "Créer l'administrateur" }));

    expect(await screen.findByRole('heading', { name: 'Connexion au back office' })).toBeTruthy();
    expect(server.admins.map((admin) => admin.email)).toEqual(['nadia.berrada@brandhub.test']);
    expect(server.callsTo('POST', '/auth/setup')[1]?.body).toEqual({ setup_code: SETUP_CODE, email: 'Nadia.Berrada@brandhub.test', full_name: 'Nadia Berrada', password: PASSWORD });

    // No authenticator yet: the password alone opens a session that only leads to the enrolment page.
    await typeCredentials(user, 'nadia.berrada@brandhub.test', PASSWORD);
    expect(await screen.findByRole('heading', { name: "Reliez votre application d'authentification" })).toBeTruthy();
    const qr = await screen.findByRole('img', { name: "QR code à scanner avec l'application d'authentification" });
    expect(qr.querySelector('path')?.getAttribute('d')?.length).toBeGreaterThan(500);
    const secret = server.admins[0]?.totp_secret as string;
    expect(screen.getByTestId('totp-secret').textContent?.replace(/\s/g, '')).toBe(secret);
    expect(screen.queryByRole('navigation')).toBeNull();

    await user.type(field('Code à 6 chiffres'), '000000');
    await user.click(screen.getByRole('button', { name: "Activer l'authentification" }));
    await waitFor(() => expect(fieldMessage(field('Code à 6 chiffres'))).toContain("n'est pas le bon"));
    expect(server.admins[0]?.totp_enabled).toBe(false);

    await user.type(field('Code à 6 chiffres'), '123 456');
    await user.click(screen.getByRole('button', { name: "Activer l'authentification" }));
    expect(await screen.findByRole('navigation', { name: 'Navigation principale' })).toBeTruthy();
    expect(server.admins[0]?.totp_enabled).toBe(true);
    expect(server.callsTo('POST', '/auth/totp/enable').at(-1)?.body).toEqual({ code: TOTP_OK });
    // One key was asked for, not one per drawing of the page.
    expect(server.callsTo('POST', '/auth/totp/start')).toHaveLength(1);
  });

  it('says what to do when the server has no setup code', async () => {
    server.setupCode = '';
    startApp(server);
    expect(await screen.findByText("L'installation depuis le navigateur est désactivée")).toBeTruthy();
    expect(screen.queryByLabelText(/^Code d'installation/)).toBeNull();
  });
});

describe('sign-in', () => {
  it('asks for the 6-digit code after the password, refuses a wrong one in words and opens the back office on the right one', async () => {
    const admin = server.addAdmin({ email: 'nadia.berrada@brandhub.test' });
    const { user } = startApp(server, '/agencies?status=suspended');

    await typeCredentials(user, 'nadia.berrada@brandhub.test', PASSWORD);
    expect(await screen.findByRole('heading', { name: "Code d'authentification" })).toBeTruthy();
    expect(server.callsTo('POST', '/auth/login')[0]?.body).toEqual({ email: 'nadia.berrada@brandhub.test', password: PASSWORD });
    expect(server.sessionAdminId).toBeNull();

    await user.type(field('Code à 6 chiffres'), '111111');
    await user.click(screen.getByRole('button', { name: 'Vérifier le code' }));
    await waitFor(() => expect(fieldMessage(field('Code à 6 chiffres'))).toContain("n'est pas le bon"));
    expect(field('Code à 6 chiffres').value).toBe('');

    await user.type(field('Code à 6 chiffres'), TOTP_OK);
    await user.click(screen.getByRole('button', { name: 'Vérifier le code' }));
    expect(await screen.findByRole('navigation', { name: 'Navigation principale' })).toBeTruthy();
    expect(server.sessionAdminId).toBe(admin.id);
    expect(server.callsTo('POST', '/auth/login').at(-1)?.body).toEqual({ email: 'nadia.berrada@brandhub.test', password: PASSWORD, totp: TOTP_OK });
    // Every write carries the header the server asks for; the fake refuses without it.
    expect(screen.getByText('Back office')).toBeTruthy();
  });

  it('says in words that the password is wrong, then that there were too many tries', async () => {
    server.addAdmin({ email: 'nadia.berrada@brandhub.test' });
    server.throttleAfter = 1;
    const { user } = startApp(server);

    await typeCredentials(user, 'nadia.berrada@brandhub.test', 'pas-le-bon-mot-de-passe');
    expect(await screen.findByText('E-mail ou mot de passe incorrect.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Trop de tentatives. Réessayez dans quelques minutes.')).toBeTruthy();
  });

  it('checks the form before asking the server', async () => {
    server.addAdmin();
    const { user } = startApp(server);
    await user.type(await screen.findByLabelText(/^Adresse e-mail/), 'pas-une-adresse');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(fieldMessage(field('Adresse e-mail'))).toBe('Cette adresse e-mail ne semble pas valide.');
    expect(server.callsTo('POST', '/auth/login')).toHaveLength(0);
  });

  it('explains a host or an address the server does not accept', async () => {
    server.addAdmin();
    server.closedToThisAddress = true;
    const { user } = startApp(server);
    expect(await screen.findByText('Accès non autorisé depuis cette adresse')).toBeTruthy();
    expect(screen.queryByLabelText(/^Mot de passe/)).toBeNull();

    // The address is accepted again: the same page leads to the sign-in.
    server.closedToThisAddress = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Connexion au back office' })).toBeTruthy();

    // Refused while the sign-in page is open (the allowed list changed): said on the page, in words.
    server.closedToThisAddress = true;
    await typeCredentials(user, 'admin1@brandhub.test', PASSWORD);
    expect(await screen.findByText(/n'est pas autorisée/)).toBeTruthy();
  });

  it('makes a temporary password be replaced before anything else, then the authenticator be linked', async () => {
    const admin = server.addAdmin({ email: 'karim.tazi@brandhub.test', full_name: 'Karim Tazi', password: 'Tmp1-k7Qm-x9Vb-R2dw', temporary: true, totp_enabled: false, totp_secret: null });
    const { user } = startApp(server);

    await typeCredentials(user, 'karim.tazi@brandhub.test', 'Tmp1-k7Qm-x9Vb-R2dw');
    expect(await screen.findByRole('heading', { name: 'Choisissez votre mot de passe' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    // Nothing of the back office was asked for on this account's behalf.
    expect(server.callsTo('GET', '/stats')).toHaveLength(0);

    await user.type(field('Mot de passe provisoire'), 'Tmp1-k7Qm-x9Vb-R2dw');
    await user.type(field('Nouveau mot de passe'), 'mon-propre-mot-de-passe');
    await user.type(field('Confirmer le nouveau mot de passe'), 'mon-propre-mot-de-passe');
    await user.click(screen.getByRole('button', { name: 'Changer le mot de passe' }));

    expect(await screen.findByRole('heading', { name: "Reliez votre application d'authentification" })).toBeTruthy();
    expect(admin.temporary).toBe(false);
    expect(admin.password).toBe('mon-propre-mot-de-passe');

    await user.type(await screen.findByLabelText(/^Code à 6 chiffres/), TOTP_OK);
    await user.click(screen.getByRole('button', { name: "Activer l'authentification" }));
    expect(await screen.findByRole('navigation', { name: 'Navigation principale' })).toBeTruthy();
  });

  it('sends an administrator whose authenticator was reset to the enrolment page after the password', async () => {
    server.addAdmin({ email: 'nadia.berrada@brandhub.test', totp_enabled: false, totp_secret: null, must_enrol_totp: true });
    const { user } = startApp(server);
    await typeCredentials(user, 'nadia.berrada@brandhub.test', PASSWORD);
    expect(await screen.findByRole('heading', { name: "Reliez votre application d'authentification" })).toBeTruthy();
    expect(await screen.findByTestId('totp-secret')).toBeTruthy();
  });
});

describe('the shell', () => {
  it('shows the mark, the navigation and signs out', async () => {
    server.signedInAs(server.addAdmin({ full_name: 'Nadia Berrada' }));
    const { user, location } = startApp(server);

    const nav = await screen.findByRole('navigation', { name: 'Navigation principale' });
    for (const name of ["Vue d'ensemble", 'Agences', 'Abonnements', 'Formules', 'Administrateurs', 'Journal']) {
      expect(within(nav).getByRole('link', { name })).toBeTruthy();
    }
    expect(screen.getByText('Back office')).toBeTruthy();

    await user.click(within(nav).getByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByText('Vous êtes déconnecté.')).toBeTruthy();
    expect(server.sessionAdminId).toBeNull();
    expect(location()).toBe('/sign-in');
  });

  it('goes back to the sign-in page, with the address to return to, when the session is over', async () => {
    server.addAdmin();
    const { location } = startApp(server, '/account');
    expect(await screen.findByRole('heading', { name: 'Connexion au back office' })).toBeTruthy();
    expect(location()).toBe('/sign-in?next=%2Faccount');
  });

  it('keeps the chosen language on the device and turns the page right-to-left in Arabic', async () => {
    server.addAdmin();
    const { user } = startApp(server);
    await screen.findByRole('heading', { name: 'Connexion au back office' });
    await user.click(screen.getByRole('radio', { name: 'العربية' }));
    expect(await screen.findByRole('heading', { name: 'الدخول إلى الإدارة الداخلية' })).toBeTruthy();
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    expect(window.localStorage.getItem('bvc.lang')).toBe('ar');
  });
});
