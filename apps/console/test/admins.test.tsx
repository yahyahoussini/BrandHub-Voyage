// @vitest-environment jsdom
// Administrators: the list, the two rules in words, creating one (the temporary password shown once), and the
// actions on a colleague, each behind a confirmation that says what happens.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, fieldMessage, prepareBrowser, startApp } from './app';
import { FakeServer, type FakeAdmin } from './fake-server';

let server: FakeServer;
let me: FakeAdmin;

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
  me = server.addAdmin({ full_name: 'Nadia Berrada', email: 'nadia@brandhub.test' });
  server.signedInAs(me);
});
afterEach(closeBrowser);

const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('administrators', () => {
  it('lists the administrators, marks your own line and offers no action on it', async () => {
    server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test', totp_enabled: false, temporary: true });
    server.addAdmin({ full_name: 'Salma Idrissi', email: 'salma@brandhub.test', is_active: false });
    const { user, location } = startApp(server, '/admins');

    expect(await screen.findByText('3 administrateurs')).toBeTruthy();
    const mine = screen.getByText('Vous').closest('tr') as HTMLElement;
    expect(within(mine).getByText('Nadia Berrada')).toBeTruthy();
    expect(within(mine).getByText('Votre compte : un autre administrateur agit dessus.')).toBeTruthy();
    expect(within(mine).queryByRole('button', { name: /^Actions/ })).toBeNull();
    expect(within(mine).getByRole('link', { name: 'Compte et sécurité' }).getAttribute('href')).toBe('/account');

    const karim = row('Karim Tazi');
    expect(within(karim).getByText('karim@brandhub.test')).toBeTruthy();
    expect(within(karim).getByText('Authentification à relier')).toBeTruthy();
    expect(within(karim).getByText('Mot de passe provisoire')).toBeTruthy();
    expect(within(karim).getByText('Jamais')).toBeTruthy();
    expect(within(row('Salma Idrissi')).getByText('Désactivé')).toBeTruthy();

    // A deactivated colleague can only be reactivated.
    await user.click(within(row('Salma Idrissi')).getByRole('button', { name: 'Actions · Salma Idrissi' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Réactiver']);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('radio', { name: 'Désactivés' }));
    await waitFor(() => expect(screen.queryByText('Karim Tazi')).toBeNull());
    expect(screen.getByText('Salma Idrissi')).toBeTruthy();
    expect(location()).toBe('/admins?state=inactive');
  });

  it('says the two rules in words, and warns the only active administrator', async () => {
    startApp(server, '/admins');

    expect(await screen.findByText('Deux règles protègent le back office')).toBeTruthy();
    expect(screen.getByText(/^Jamais sur soi-même : vous ne pouvez ni désactiver votre propre compte/)).toBeTruthy();
    expect(screen.getByText(/^Jamais le dernier : le dernier administrateur actif ne peut pas être désactivé/)).toBeTruthy();
    expect(await screen.findByText('Vous êtes le seul administrateur actif')).toBeTruthy();
  });

  it('shows the last-administrator rule when the server refuses to deactivate', async () => {
    const karim = server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
    const { user } = startApp(server, '/admins');

    await user.click(await screen.findByRole('button', { name: 'Actions · Karim Tazi' }));
    await user.click(screen.getByRole('menuitem', { name: 'Désactiver' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Désactiver le compte de Karim Tazi ?' });
    expect(within(dialog).getByText(/déconnectée tout de suite et ne peut plus se connecter au back office/)).toBeTruthy();
    // Nothing is sent before the confirmation.
    expect(server.callsTo('POST', `/admins/${karim.id}/deactivate`)).toHaveLength(0);

    // Meanwhile Karim switched everybody else off: the server holds the rule.
    server.refuseNext('POST', `/admins/${karim.id}/deactivate`, 422, 'last_admin', 'The last active administrator cannot be deactivated');
    await user.click(within(dialog).getByRole('button', { name: 'Désactiver' }));

    expect(await screen.findByText('Le dernier administrateur actif ne peut pas être désactivé : plus personne ne pourrait se connecter.')).toBeTruthy();
    expect(within(row('Karim Tazi')).getByText('Actif')).toBeTruthy();
    expect(karim.is_active).toBe(true);
  });

  it('deactivates a colleague after the confirmation, then reactivates them', async () => {
    const karim = server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
    const { user } = startApp(server, '/admins');

    await user.click(await screen.findByRole('button', { name: 'Actions · Karim Tazi' }));
    await user.click(screen.getByRole('menuitem', { name: 'Désactiver' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Désactiver le compte de Karim Tazi ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Désactiver' }));

    expect(await screen.findByText('Compte de Karim Tazi désactivé.')).toBeTruthy();
    await waitFor(() => expect(within(row('Karim Tazi')).getByText('Désactivé')).toBeTruthy());
    expect(karim.is_active).toBe(false);
    // Nadia is now alone: the page says so.
    expect(await screen.findByText('Vous êtes le seul administrateur actif')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Actions · Karim Tazi' }));
    await user.click(screen.getByRole('menuitem', { name: 'Réactiver' }));
    const again = await screen.findByRole('alertdialog', { name: 'Réactiver le compte de Karim Tazi ?' });
    await user.click(within(again).getByRole('button', { name: 'Réactiver' }));
    expect(await screen.findByText('Compte de Karim Tazi réactivé.')).toBeTruthy();
    expect(karim.is_active).toBe(true);
    await waitFor(() => expect(screen.queryByText('Vous êtes le seul administrateur actif')).toBeNull());
  });

  it('creates an administrator and shows the temporary password once', async () => {
    server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
    const { user } = startApp(server, '/admins');

    await user.click(await screen.findByRole('button', { name: 'Nouvel administrateur' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvel administrateur' });
    const input = (label: RegExp) => within(dialog).getByLabelText(label, { selector: 'input' });
    await user.type(input(/^Nom complet/), 'Y');
    await user.type(input(/^Adresse e-mail/), 'yasmine');
    await user.click(within(dialog).getByRole('button', { name: "Créer l'administrateur" }));
    expect(fieldMessage(input(/^Nom complet/))).toBe('Le nom doit contenir entre 2 et 120 caractères.');
    expect(fieldMessage(input(/^Adresse e-mail/))).toContain('Cette adresse e-mail ne semble pas valide.');
    expect(server.callsTo('POST', '/admins')).toHaveLength(0);

    await user.clear(input(/^Nom complet/));
    await user.type(input(/^Nom complet/), 'Yasmine El Fassi');
    await user.clear(input(/^Adresse e-mail/));
    await user.type(input(/^Adresse e-mail/), 'karim@brandhub.test');
    await user.click(within(dialog).getByRole('button', { name: "Créer l'administrateur" }));
    await waitFor(() => expect(fieldMessage(input(/^Adresse e-mail/))).toContain('Un administrateur a déjà cette adresse e-mail.'));

    await user.clear(input(/^Adresse e-mail/));
    await user.type(input(/^Adresse e-mail/), 'yasmine@brandhub.test');
    await user.click(within(dialog).getByRole('button', { name: "Créer l'administrateur" }));

    const secret = await screen.findByRole('dialog', { name: 'Mot de passe provisoire' });
    const password = server.issuedPasswords[0] as string;
    expect(within(secret).getByTestId('one-time-password').textContent).toBe(password);
    expect(within(secret).getByText('Il ne sera plus jamais affiché')).toBeTruthy();
    expect(within(secret).getByText(/Yasmine El Fassi \(yasmine@brandhub\.test\)/)).toBeTruthy();
    expect(server.callsTo('POST', '/admins').at(-1)?.body).toEqual({ email: 'yasmine@brandhub.test', full_name: 'Yasmine El Fassi' });

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('one-time-password')).toBeTruthy();
    await user.click(within(secret).getByRole('button', { name: "C'est noté, fermer" }));
    await waitFor(() => expect(screen.queryByTestId('one-time-password')).toBeNull());
    expect(document.body.textContent).not.toContain(password);

    // The new colleague is in the list, with a temporary password and no authenticator yet.
    const yasmine = await waitFor(() => row('Yasmine El Fassi'));
    expect(within(yasmine).getByText('Mot de passe provisoire')).toBeTruthy();
    expect(within(yasmine).getByText('Authentification à relier')).toBeTruthy();
  });

  it("resets a colleague's authenticator after saying what happens", async () => {
    const karim = server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
    const { user } = startApp(server, '/admins');

    await user.click(await screen.findByRole('button', { name: 'Actions · Karim Tazi' }));
    await user.click(screen.getByRole('menuitem', { name: "Réinitialiser l'authentification" }));
    const dialog = await screen.findByRole('alertdialog', { name: "Réinitialiser l'authentification de Karim Tazi ?" });
    expect(within(dialog).getByText(/elle doit relier une nouvelle application avant de pouvoir travailler/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: "Réinitialiser l'authentification" }));

    expect(await screen.findByText('Authentification de Karim Tazi réinitialisée.')).toBeTruthy();
    await waitFor(() => expect(within(row('Karim Tazi')).getByText('Authentification à relier')).toBeTruthy());
    expect(karim.totp_enabled).toBe(false);
    expect(karim.must_enrol_totp).toBe(true);
  });

  it("resets a colleague's password and shows the new temporary one once", async () => {
    const karim = server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
    const { user } = startApp(server, '/admins');

    await user.click(await screen.findByRole('button', { name: 'Actions · Karim Tazi' }));
    await user.click(screen.getByRole('menuitem', { name: 'Réinitialiser le mot de passe' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Réinitialiser le mot de passe de Karim Tazi ?' });
    expect(within(dialog).getByText(/Un mot de passe provisoire vous est affiché une seule fois/)).toBeTruthy();
    expect(server.issuedPasswords).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Réinitialiser le mot de passe' }));

    const secret = await screen.findByRole('dialog', { name: 'Mot de passe provisoire' });
    const password = server.issuedPasswords[0] as string;
    expect(within(secret).getByTestId('one-time-password').textContent).toBe(password);
    expect(within(secret).getByText(/Karim Tazi \(karim@brandhub\.test\)/)).toBeTruthy();
    expect(karim.password).toBe(password);
    await user.click(within(secret).getByRole('button', { name: "C'est noté, fermer" }));
    await waitFor(() => expect(screen.queryByTestId('one-time-password')).toBeNull());
    expect(document.body.textContent).not.toContain(password);
  });
});
