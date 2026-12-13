// @vitest-environment jsdom
// Subscription periods: the ones ending soon, the filtered list, opening a period for an agency and changing one.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

/** A date field takes its value whole, as the browser's picker gives it. */
function setDate(input: HTMLElement, day: string) {
  fireEvent.change(input, { target: { value: day } });
}

describe('subscriptions', () => {
  it('lists the periods ending within 30 days and opens the next one from the day after', async () => {
    const plan = server.addPlan({ name: 'Essentiel', price_minor: 49900 });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons' });
    const ending = server.addSubscription(atlas, plan, { starts_on: '2026-03-23', ends_on: '2027-03-22' });
    server.addSubscription(server.addAgency({ trade_name: 'Rihla Voyages' }), plan, { ends_on: '2027-12-31' });
    const { user } = startApp(server, '/subscriptions');

    const row = (await screen.findByText('Atlas Horizons')).closest('tr') as HTMLElement;
    expect(within(row).getByText('12 jours')).toBeTruthy();
    expect(screen.queryByText('Rihla Voyages')).toBeNull();

    await user.click(within(row).getByRole('button', { name: 'Ouvrir la période suivante' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle période pour Atlas Horizons' });
    expect(within(dialog).getByText(/est close la veille/)).toBeTruthy();
    const start = within(dialog).getByLabelText(/^Début/) as HTMLInputElement;
    expect(start.value).toBe('2027-03-23');
    expect((within(dialog).getByLabelText(/^Formule/) as HTMLSelectElement).value).toBe(plan.id);
    expect((within(dialog).getByLabelText(/^Prix/, { selector: 'input' }) as HTMLInputElement).value).toMatch(/^499/);

    // An end before the start is refused on the page.
    setDate(within(dialog).getByLabelText(/^Fin/), '2027-03-01');
    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir la période' }));
    expect(fieldMessage(within(dialog).getByLabelText(/^Fin/))).toBe('La date de fin ne peut pas précéder la date de début.');
    expect(server.callsTo('POST', /\/subscriptions$/)).toHaveLength(0);

    setDate(within(dialog).getByLabelText(/^Fin/), '2028-03-22');
    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir la période' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.callsTo('POST', `/agencies/${atlas.id}/subscriptions`)[0]?.body).toEqual({
      plan_id: plan.id,
      starts_on: '2027-03-23',
      ends_on: '2028-03-22',
      price_minor: 49900,
      status: 'active',
      notes: null,
    });
    expect(await screen.findByText('Période ouverte.')).toBeTruthy();
    expect(ending.ends_on).toBe('2027-03-22');
  });

  it('filters all periods from the address and changes one by sending only what changed', async () => {
    const plan = server.addPlan({ name: 'Essentiel', price_minor: 49900 });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons' });
    const running = server.addSubscription(atlas, plan, { starts_on: '2027-01-01', ends_on: '2027-12-31' });
    server.addSubscription(server.addAgency({ trade_name: 'Rihla Voyages' }), plan, { starts_on: '2026-01-01', ends_on: '2026-12-31' });
    const { user, location } = startApp(server, '/subscriptions?view=all&status=expired');

    expect(await screen.findByText('Rihla Voyages')).toBeTruthy();
    expect(screen.queryByText('Atlas Horizons')).toBeNull();
    expect(server.callsTo('GET', '/subscriptions').at(-1)?.query.get('status')).toBe('expired');
    // Stored "active", past its end date: read as expired.
    expect(within(screen.getByText('Rihla Voyages').closest('tr') as HTMLElement).getByText('Expiré')).toBeTruthy();

    await user.selectOptions(field('Statut de la période'), 'active');
    expect(await screen.findByText('Atlas Horizons')).toBeTruthy();
    expect(location()).toBe('/subscriptions?view=all&status=active');

    await user.click(screen.getByRole('button', { name: 'Modifier la période · Atlas Horizons' }));
    const dialog = await screen.findByRole('dialog', { name: 'Modifier la période de Atlas Horizons' });
    setDate(within(dialog).getByLabelText(/^Fin/), '2027-06-30');
    await user.selectOptions(within(dialog).getByLabelText(/^Statut/), 'past_due');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(server.callsTo('PATCH', `/subscriptions/${running.id}`)[0]?.body).toEqual({ ends_on: '2027-06-30', status: 'past_due' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(running.status).toBe('past_due');
  });

  it('says in words when the dates meet another open period', async () => {
    const plan = server.addPlan({ name: 'Essentiel' });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons' });
    const first = server.addSubscription(atlas, plan, { starts_on: '2027-01-01', ends_on: '2027-06-30' });
    server.addSubscription(atlas, plan, { starts_on: '2027-07-01', ends_on: '2027-12-31' });
    const { user } = startApp(server, '/subscriptions?view=all');

    await user.click((await screen.findAllByRole('button', { name: 'Modifier la période · Atlas Horizons' }))[1] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: 'Modifier la période de Atlas Horizons' });
    setDate(within(dialog).getByLabelText(/^Fin/), '2027-08-15');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText(/Ces dates chevauchent une autre période ouverte de cette agence \(début le 1 juil\. 2027\)/)).toBeTruthy();
    expect(first.ends_on).toBe('2027-06-30');
  });

  it('opens a period for an agency found by its name', async () => {
    const plan = server.addPlan({ name: 'Essentiel', price_minor: 49900 });
    server.addPlan({ name: 'Ancienne formule', is_active: false });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons', status: 'trial' });
    server.addAgency({ trade_name: 'Atlas Fermée', status: 'closed' });
    const { user } = startApp(server, '/subscriptions?view=all');

    expect(await screen.findByText("Aucune période d'abonnement")).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Nouvelle période' })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: "Nouvelle période d'abonnement" });

    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir la période' }));
    expect(within(dialog).getByText('Choisissez une agence.')).toBeTruthy();
    expect(within(dialog).getByText('Choisissez une formule.')).toBeTruthy();

    await user.type(within(dialog).getByRole('combobox', { name: /Agence/ }), 'atlas');
    // A closed account is not offered.
    await user.click(await screen.findByRole('option', { name: /Atlas Horizons/ }));
    expect(screen.queryByRole('option', { name: /Atlas Fermée/ })).toBeNull();
    expect(within(within(dialog).getByLabelText(/^Formule/)).queryByRole('option', { name: 'Ancienne formule' })).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/^Formule/), plan.id);
    setDate(within(dialog).getByLabelText(/^Début/), '2027-03-01');
    const price = within(dialog).getByLabelText(/^Prix/, { selector: 'input' });
    await user.clear(price);
    await user.type(price, '450');
    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir la période' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.callsTo('POST', `/agencies/${atlas.id}/subscriptions`)[0]?.body).toEqual({ plan_id: plan.id, starts_on: '2027-03-01', ends_on: null, price_minor: 45000, status: 'active', notes: null });
    // The server says the trial agency became active: the person is told.
    expect(await screen.findByText(/L'agence est passée de l'essai à active\./)).toBeTruthy();
    expect(atlas.status).toBe('active');
  });

  it("opens and changes periods from an agency's page", async () => {
    const plan = server.addPlan({ name: 'Essentiel' });
    const atlas = server.addAgency({ trade_name: 'Atlas Horizons' });
    server.addSubscription(atlas, plan, { starts_on: '2027-01-01', ends_on: null });
    const { user } = startApp(server, `/agencies/${atlas.id}`);

    await user.click(await screen.findByRole('tab', { name: /Abonnements/ }));
    expect(await screen.findByText('1 période')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Nouvelle période' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle période pour Atlas Horizons' });
    setDate(within(dialog).getByLabelText(/^Début/), '2027-04-01');
    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir la période' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/La période qui était en cours a été close la veille\./)).toBeTruthy();
    expect(await screen.findByText('2 périodes')).toBeTruthy();
  });
});
