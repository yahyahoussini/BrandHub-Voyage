// @vitest-environment jsdom
// Plans: the list, creating and changing one, switching one off with a confirmation that says what it does.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, fieldMessage, prepareBrowser, startApp } from './app';
import { FakeServer } from './fake-server';

let server: FakeServer;

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
  server.signedInAs(server.addAdmin());
});
afterEach(closeBrowser);

describe('plans', () => {
  it('lists plans with price, limits and state, and filters by state', async () => {
    server.addPlan({ name: 'Essentiel', code: 'essentiel', price_minor: 49900, max_users: 5, max_branches: 1, max_bookings_per_month: null });
    server.addPlan({ name: 'Réseau', code: 'reseau', price_minor: 1490000, billing_period: 'year', max_users: null, max_branches: null, max_bookings_per_month: null, is_active: false });
    const { user, location } = startApp(server, '/plans');

    const essentiel = (await screen.findByText('Essentiel')).closest('tr') as HTMLElement;
    expect(within(essentiel).getByText('Utilisateurs : 5')).toBeTruthy();
    expect(within(essentiel).getByText('Proposée')).toBeTruthy();
    expect(within(essentiel).getByText('par mois')).toBeTruthy();
    const reseau = screen.getByText('Réseau').closest('tr') as HTMLElement;
    expect(within(reseau).getByText('Aucune limite')).toBeTruthy();
    expect(within(reseau).getByText('Désactivée')).toBeTruthy();
    expect(within(reseau).getByText('par an')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Désactivées' }));
    await waitFor(() => expect(screen.queryByText('Essentiel')).toBeNull());
    expect(screen.getByText('Réseau')).toBeTruthy();
    expect(location()).toBe('/plans?state=inactive');
  });

  it('creates a plan, checking the form first and saying when the code is taken', async () => {
    server.addPlan({ name: 'Essentiel', code: 'essentiel' });
    const { user } = startApp(server, '/plans');

    await user.click(await screen.findByRole('button', { name: 'Nouvelle formule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle formule' });
    const input = (label: RegExp) => within(dialog).getByLabelText(label, { selector: 'input' });
    await user.type(input(/^Nom/), 'Croissance');
    await user.type(input(/^Code/), 'Essentiel');
    await user.type(input(/^Utilisateurs actifs max/), '0');
    await user.click(within(dialog).getByRole('button', { name: 'Créer' }));
    expect(fieldMessage(input(/^Prix/))).toBe('Saisissez un prix (0 pour une formule gratuite).');
    expect(fieldMessage(input(/^Utilisateurs actifs max/))).toBe('Saisissez un nombre entier à partir de 1, ou laissez vide.');
    expect(server.callsTo('POST', '/plans')).toHaveLength(0);

    await user.type(input(/^Prix/), '990');
    await user.clear(input(/^Utilisateurs actifs max/));
    await user.type(input(/^Utilisateurs actifs max/), '15');
    await user.click(within(dialog).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(fieldMessage(input(/^Code/))).toBe('Une autre formule porte déjà ce code.'));

    await user.clear(input(/^Code/));
    await user.type(input(/^Code/), 'croissance');
    await user.click(within(dialog).getByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.callsTo('POST', '/plans').at(-1)?.body).toEqual({
      code: 'croissance',
      name: 'Croissance',
      price_minor: 99000,
      currency: 'MAD',
      billing_period: 'month',
      max_users: 15,
      max_branches: null,
      max_bookings_per_month: null,
      sort_order: 0,
      is_active: true,
    });
    expect(await screen.findByText('Croissance')).toBeTruthy();
  });

  it('changes a plan by sending only what changed, and locks the billing period of a plan in use', async () => {
    const plan = server.addPlan({ name: 'Essentiel', code: 'essentiel', price_minor: 49900, features: { support: 'email' } });
    server.addSubscription(server.addAgency(), plan);
    const { user } = startApp(server, '/plans');

    await user.click(await screen.findByRole('button', { name: 'Actions · Essentiel' }));
    // A plan agencies were on is kept for the history: no deletion is offered.
    expect(screen.queryByRole('menuitem', { name: 'Supprimer' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Modifier' }));
    const dialog = await screen.findByRole('dialog', { name: 'Modifier la formule Essentiel' });
    expect(within(dialog).getByText(/sa périodicité ne peut plus changer/)).toBeTruthy();
    expect((within(dialog).getByRole('radio', { name: 'Annuelle' }) as HTMLInputElement).disabled).toBe(true);

    const price = within(dialog).getByLabelText(/^Prix/, { selector: 'input' });
    await user.clear(price);
    await user.type(price, '599');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(server.callsTo('PATCH', `/plans/${plan.id}`)[0]?.body).toEqual({ price_minor: 59900 }));
    expect(plan.features).toEqual({ support: 'email' });
  });

  it('switches a plan off after saying what that does, and offers it again', async () => {
    const plan = server.addPlan({ name: 'Essentiel', code: 'essentiel' });
    const { user } = startApp(server, '/plans');

    await user.click(await screen.findByRole('button', { name: 'Actions · Essentiel' }));
    await user.click(screen.getByRole('menuitem', { name: 'Désactiver' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Désactiver la formule Essentiel ?' });
    expect(within(dialog).getByText(/Elle ne pourra plus être donnée à une agence/)).toBeTruthy();
    expect(plan.is_active).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Désactiver' }));
    await waitFor(() => expect(plan.is_active).toBe(false));
    expect(await screen.findByText('Désactivée')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Actions · Essentiel' }));
    await user.click(screen.getByRole('menuitem', { name: 'Proposer de nouveau' }));
    await waitFor(() => expect(plan.is_active).toBe(true));
  });

  it('deletes a plan that was never used', async () => {
    server.addPlan({ name: 'Brouillon', code: 'brouillon' });
    const { user } = startApp(server, '/plans');
    await user.click(await screen.findByRole('button', { name: 'Actions · Brouillon' }));
    await user.click(screen.getByRole('menuitem', { name: 'Supprimer' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Supprimer la formule Brouillon ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('Aucune formule')).toBeTruthy();
    expect(server.plans).toHaveLength(0);
  });
});
