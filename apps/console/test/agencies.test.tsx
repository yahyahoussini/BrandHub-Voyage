// @vitest-environment jsdom
// Agencies: the list and its filters, creating one (the owner's one-time password is shown once), and the
// decisions about an account, each with what it does written in the window and a reason where the server keeps one.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, field, fieldMessage, prepareBrowser, startApp } from './app';
import { FakeServer } from './fake-server';

let server: FakeServer;

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
  server.signedInAs(server.addAdmin());
});
afterEach(closeBrowser);

describe('the list of agencies', () => {
  it('shows the accounts with their status and plan, and filters from the address and the search box', async () => {
    const plan = server.addPlan({ name: 'Essentiel' });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons', slug: 'atlas-horizons', city: 'Marrakech' });
    server.addSubscription(atlas, plan);
    server.addAgency({ trade_name: 'Rihla Voyages', slug: 'rihla-voyages', city: 'Fès', status: 'suspended', suspended_reason: 'Impayé' });
    const { user, location } = startApp(server, '/agencies?status=suspended');

    expect(await screen.findByText('Rihla Voyages')).toBeTruthy();
    expect(screen.queryByText('Atlas Horizons')).toBeNull();
    expect(server.callsTo('GET', '/agencies').at(-1)?.query.get('status')).toBe('suspended');
    expect(screen.getByText('1 agence')).toBeTruthy();

    await user.selectOptions(field('Statut du compte'), '');
    expect(await screen.findByText('Atlas Horizons')).toBeTruthy();
    const row = screen.getByText('Atlas Horizons').closest('tr') as HTMLElement;
    expect(within(row).getByText('Essentiel')).toBeTruthy();
    expect(within(row).getByText('atlas-horizons')).toBeTruthy();

    await user.type(field('Rechercher'), 'rihla{Enter}');
    await waitFor(() => expect(screen.queryByText('Atlas Horizons')).toBeNull());
    expect(location()).toBe('/agencies?q=rihla');

    await user.clear(field('Rechercher'));
    await user.type(field('Rechercher'), 'introuvable{Enter}');
    expect(await screen.findByText('Aucune agence ne correspond à ces filtres.')).toBeTruthy();
  });

  it('invites to create the first agency when there is none', async () => {
    startApp(server, '/agencies');
    expect(await screen.findByText("Aucune agence pour l'instant")).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Nouvelle agence' }).length).toBeGreaterThan(0);
  });
});

describe('creating an agency', () => {
  it('shows the owner\'s temporary password once, with the warning, then never again', async () => {
    const plan = server.addPlan({ name: 'Essentiel' });
    server.addPlan({ name: 'Ancienne formule', is_active: false });
    const { user, location } = startApp(server, '/agencies/new');

    await user.type(await screen.findByLabelText(/^Nom commercial/), 'Safar El Baraka');
    // The identifier follows the trade name until it is written by hand.
    expect(field("Identifiant de l'agence").value).toBe('safar-el-baraka');
    await user.type(field('Raison sociale'), 'Safar El Baraka SARL');
    await user.type(field('Ville'), 'Casablanca');
    await user.type(field('Nom complet du gérant'), 'Hicham Ouazzani');
    await user.type(field('E-mail du gérant'), 'pas-une-adresse');
    await user.click(screen.getByRole('button', { name: "Créer l'agence" }));
    expect(fieldMessage(field('E-mail du gérant'))).toBe('Cette adresse e-mail ne semble pas valide.');
    expect(server.callsTo('POST', '/agencies')).toHaveLength(0);

    await user.clear(field('E-mail du gérant'));
    await user.type(field('E-mail du gérant'), 'hicham@safar-baraka.test');
    // Only plans still offered can be given.
    expect(within(field('Formule')).queryByRole('option', { name: 'Ancienne formule' })).toBeNull();
    await user.selectOptions(field('Formule'), plan.id);
    expect(field("Jours d'essai").value).toBe('14');
    await user.click(screen.getByRole('button', { name: "Créer l'agence" }));

    const dialog = await screen.findByRole('dialog', { name: 'Mot de passe provisoire du gérant' });
    const password = server.issuedPasswords[0] as string;
    expect(within(dialog).getByTestId('one-time-password').textContent).toBe(password);
    expect(within(dialog).getByText('Il ne sera plus jamais affiché')).toBeTruthy();
    expect(within(dialog).getByText(/Hicham Ouazzani \(hicham@safar-baraka\.test\)/)).toBeTruthy();
    expect(server.callsTo('POST', '/agencies')[0]?.body).toEqual({
      slug: 'safar-el-baraka',
      legal_name: 'Safar El Baraka SARL',
      trade_name: 'Safar El Baraka',
      city: 'Casablanca',
      phone: null,
      email: null,
      licence_type: null,
      licence_no: null,
      owner_email: 'hicham@safar-baraka.test',
      owner_full_name: 'Hicham Ouazzani',
      plan_id: plan.id,
      trial_days: 14,
    });

    await user.click(within(dialog).getByRole('button', { name: 'Copier le mot de passe' }));
    expect(await within(dialog).findByText('Copié dans le presse-papiers')).toBeTruthy();
    expect(await window.navigator.clipboard.readText()).toBe(password);

    // Escape does not close it: only its own button does.
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('one-time-password')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: "C'est noté, fermer" }));

    // On the new agency's page: the account is there, the password is nowhere.
    expect(await screen.findByRole('heading', { name: 'Safar El Baraka' })).toBeTruthy();
    const created = server.agencies[0];
    expect(location()).toBe(`/agencies/${created?.id}`);
    expect(screen.queryByTestId('one-time-password')).toBeNull();
    expect(document.body.textContent).not.toContain(password);
    await user.click(screen.getByRole('tab', { name: /Utilisateurs/ }));
    expect(await screen.findByText('hicham@safar-baraka.test')).toBeTruthy();
    expect(document.body.textContent).not.toContain(password);
    expect(server.callsTo('POST', '/agencies')).toHaveLength(1);
  });

  it('says under the field that an identifier or an owner e-mail is already taken', async () => {
    server.addAgency({ slug: 'atlas-horizons', trade_name: 'Atlas Horizons' });
    const { user } = startApp(server, '/agencies/new');

    await user.type(await screen.findByLabelText(/^Nom commercial/), 'Atlas Horizons');
    await user.type(field('Raison sociale'), 'Atlas Horizons SARL');
    await user.type(field('Nom complet du gérant'), 'Salma Bennani');
    await user.type(field('E-mail du gérant'), 'salma@atlas-horizons.test');
    await user.click(screen.getByRole('button', { name: "Créer l'agence" }));
    await waitFor(() => expect(fieldMessage(field("Identifiant de l'agence"))).toBe('Cet identifiant est déjà pris par une autre agence.'));
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.clear(field("Identifiant de l'agence"));
    await user.type(field("Identifiant de l'agence"), 'atlas-horizons-2');
    server.refuseNext('POST', '/agencies', 409, 'conflict', 'This email already signs in to an agency', { field: 'owner_email' });
    await user.click(screen.getByRole('button', { name: "Créer l'agence" }));
    await waitFor(() => expect(fieldMessage(field('E-mail du gérant'))).toBe('Cette adresse e-mail se connecte déjà à une agence.'));
  });
});

describe("an agency's page", () => {
  async function openAction(user: ReturnType<typeof startApp>['user'], name: string) {
    await user.click(await screen.findByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name }));
  }

  it('suspends with a reason, after saying what the suspension does', async () => {
    const agency = server.addAgency({ trade_name: 'Atlas Horizons' });
    const { user } = startApp(server, `/agencies/${agency.id}`);

    await openAction(user, 'Suspendre le compte');
    const dialog = await screen.findByRole('alertdialog', { name: 'Suspendre Atlas Horizons ?' });
    expect(within(dialog).getByText(/Tous les utilisateurs de l'agence sont déconnectés tout de suite/)).toBeTruthy();

    // No reason, no suspension.
    await user.click(within(dialog).getByRole('button', { name: 'Suspendre' }));
    expect(fieldMessage(within(dialog).getByLabelText(/^Motif/))).toBe('Écrivez le motif (3 à 500 caractères).');
    expect(server.callsTo('POST', /\/suspend$/)).toHaveLength(0);
    expect(agency.status).toBe('active');

    await user.type(within(dialog).getByLabelText(/^Motif/), 'Abonnement impayé depuis deux mois');
    await user.click(within(dialog).getByRole('button', { name: 'Suspendre' }));

    expect(await screen.findByText('Compte suspendu')).toBeTruthy();
    expect(screen.getByText('Motif : Abonnement impayé depuis deux mois')).toBeTruthy();
    expect(server.callsTo('POST', `/agencies/${agency.id}/suspend`)[0]?.body).toEqual({ reason: 'Abonnement impayé depuis deux mois' });
    expect(agency.status).toBe('suspended');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // The journal of the account tells it, reason included.
    await user.click(screen.getByRole('tab', { name: 'Journal' }));
    const journal = screen.getByRole('tabpanel');
    expect(await within(journal).findByText('Agence suspendue')).toBeTruthy();
    expect(within(journal).getByText('Motif : Abonnement impayé depuis deux mois')).toBeTruthy();

    // A suspended account can be reactivated or closed, not suspended again.
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    expect(screen.getByRole('menuitem', { name: 'Réactiver le compte' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Suspendre le compte' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Réactiver le compte' }));
    const again = await screen.findByRole('alertdialog', { name: 'Réactiver Atlas Horizons ?' });
    expect(within(again).getByText(/peuvent de nouveau se connecter/)).toBeTruthy();
    await user.click(within(again).getByRole('button', { name: 'Réactiver' }));
    await waitFor(() => expect(agency.status).toBe('active'));
    await waitFor(() => expect(screen.queryByText('Compte suspendu')).toBeNull());
  });

  it('closes an account for good with a reason, and offers no action on it afterwards', async () => {
    const agency = server.addAgency({ trade_name: 'Rihla Voyages' });
    const { user } = startApp(server, `/agencies/${agency.id}`);

    await openAction(user, 'Clôturer le compte');
    const dialog = await screen.findByRole('alertdialog', { name: 'Clôturer définitivement Rihla Voyages ?' });
    expect(within(dialog).getByText(/Cette action est définitive/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Motif/), "Cessation d'activité");
    await user.click(within(dialog).getByRole('button', { name: 'Clôturer définitivement' }));

    expect(await screen.findByText('Compte clôturé')).toBeTruthy();
    expect(server.callsTo('POST', `/agencies/${agency.id}/close`)[0]?.body).toEqual({ reason: "Cessation d'activité" });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull());
    expect(screen.queryByRole('button', { name: "Modifier l'identité" })).toBeNull();
  });

  it('keeps the window open with the refusal in words when the server says no', async () => {
    const agency = server.addAgency({ trade_name: 'Atlas Horizons' });
    const { user } = startApp(server, `/agencies/${agency.id}`);
    await openAction(user, 'Suspendre le compte');
    const dialog = await screen.findByRole('alertdialog');
    // A colleague closed the account meanwhile.
    agency.status = 'closed';
    await user.type(within(dialog).getByLabelText(/^Motif/), 'Impayé');
    await user.click(within(dialog).getByRole('button', { name: 'Suspendre' }));
    expect(await within(dialog).findByText("Cette action n'est pas possible dans l'état actuel de l'élément.")).toBeTruthy();
  });

  it("resets the owner's password and shows the new one once", async () => {
    const agency = server.addAgency({ trade_name: 'Atlas Horizons' });
    const owner = agency.users[0];
    const { user } = startApp(server, `/agencies/${agency.id}`);

    await openAction(user, 'Réinitialiser le mot de passe du gérant');
    const dialog = await screen.findByRole('alertdialog', { name: 'Réinitialiser le mot de passe du gérant ?' });
    expect(within(dialog).getByText(/montré une seule fois/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Réinitialiser' }));

    const secret = await screen.findByRole('dialog', { name: 'Mot de passe provisoire du gérant' });
    expect(within(secret).getByTestId('one-time-password').textContent).toBe(server.issuedPasswords[0]);
    // Where the owner signs in goes with the password.
    expect(within(secret).getByText('Adresse de connexion :')).toBeTruthy();
    expect(within(secret).getByTestId('sign-in-url').textContent).toBe('https://voyage.example.test/');
    expect(server.callsTo('POST', `/agencies/${agency.id}/reset-owner-password`)[0]?.body).toEqual({ user_id: owner?.id });
    await user.click(within(secret).getByRole('button', { name: "C'est noté, fermer" }));
    await waitFor(() => expect(screen.queryByTestId('one-time-password')).toBeNull());
    expect(document.body.textContent).not.toContain(server.issuedPasswords[0]);
  });

  it('edits the identity, sending only what changed', async () => {
    const agency = server.addAgency({ trade_name: 'Atlas Horizons', city: 'Marrakech' });
    const { user } = startApp(server, `/agencies/${agency.id}`);

    await user.click(await screen.findByRole('button', { name: "Modifier l'identité" }));
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'identité de Atlas Horizons" });
    await user.clear(within(dialog).getByLabelText(/^Ville/));
    await user.type(within(dialog).getByLabelText(/^Ville/), 'Agadir');
    await user.type(within(dialog).getByLabelText(/^ICE/), '001234567000089');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(server.callsTo('PATCH', `/agencies/${agency.id}`)[0]?.body).toEqual({ city: 'Agadir', ice: '001234567000089' }));
    expect(await screen.findByText('001234567000089')).toBeTruthy();
    // In the page's heading and in the identity card.
    expect(screen.getAllByText('Agadir')).toHaveLength(2);
  });

  it('shows usage against the limits of the plan and says which ones the platform refuses', async () => {
    const plan = server.addPlan({ name: 'Essentiel', max_users: 1, max_branches: 3, max_bookings_per_month: null });
    const agency = server.addAgency({ trade_name: 'Atlas Horizons' });
    agency.users.push(server.user({ email: 'agent@atlas.test' }));
    server.addSubscription(agency, plan);
    startApp(server, `/agencies/${agency.id}`);

    expect(await screen.findByText('2 sur 1')).toBeTruthy();
    expect(screen.getByText('Limite dépassée')).toBeTruthy();
    expect(screen.getByText('1 sur 3')).toBeTruthy();
    expect(screen.getByText(/12 · Sans limite/)).toBeTruthy();
    expect(screen.getByText(/La plateforme refuse un utilisateur actif ou une succursale active de plus que la formule/)).toBeTruthy();
    expect(screen.getByText(/Les réservations du mois sont seulement comptées/)).toBeTruthy();
  });

  it('says that an agency does not exist', async () => {
    startApp(server, '/agencies/00000000-0000-4000-8000-00000000ffff');
    expect(await screen.findByText('Élément introuvable.')).toBeTruthy();
  });
});
