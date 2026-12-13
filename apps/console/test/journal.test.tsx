// @vitest-environment jsdom
// The journal: lines in words, and the filters (who, what, when, which agency) carried by the address.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, field, prepareBrowser, startApp } from './app';
import { FakeServer, type FakeAdmin, type FakeAuditLine } from './fake-server';

let server: FakeServer;
let nadia: FakeAdmin;
let karim: FakeAdmin;

function line(over: Partial<FakeAuditLine>): void {
  server.audit.push({ id: server.audit.length + 1, at: '2027-03-09T10:00:00.000Z', admin_id: nadia.id, action: 'admin.login', target_type: 'platform_admin', target_id: nadia.id, detail: {}, ip: '196.12.0.7', ...over });
}

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
  nadia = server.addAdmin({ full_name: 'Nadia Berrada', email: 'nadia@brandhub.test' });
  karim = server.addAdmin({ full_name: 'Karim Tazi', email: 'karim@brandhub.test' });
  server.signedInAs(nadia);
});
afterEach(closeBrowser);

const rows = () => screen.getAllByRole('row').slice(1);
/** The lines shown: the action filter offers the same words as options, which are not lines. */
const lines = () => within(screen.getByRole('table'));

describe('journal', () => {
  it('shows lines newest first, in words, and filters them by action and administrator', async () => {
    const agency = server.addAgency({ trade_name: 'Atlas Évasion' });
    line({ at: '2027-03-01T08:00:00.000Z', action: 'plan.created', target_type: 'plan', target_id: server.addPlan().id, detail: { code: 'essentiel', name: 'Essentiel' } });
    line({ at: '2027-03-05T09:00:00.000Z', admin_id: karim.id, action: 'agency.suspended', target_type: 'agency', target_id: agency.id, detail: { reason: 'Factures impayées', previous_status: 'active', sessions_revoked: 2 }, ip: '41.250.3.9' });
    line({ at: '2027-03-08T11:00:00.000Z', action: 'agency.updated', target_type: 'agency', target_id: agency.id, detail: { changes: { city: { from: 'Rabat', to: 'Salé' } } } });
    const { user, location } = startApp(server, '/journal');

    expect(await screen.findByText('3 lignes')).toBeTruthy();
    expect(rows().map((row) => within(row).getAllByRole('cell')[2]?.textContent)).toEqual(['Agence modifiée', 'Agence suspendue', 'Formule créée']);

    const suspended = lines().getByText('Agence suspendue').closest('tr') as HTMLElement;
    expect(within(suspended).getByText('Karim Tazi')).toBeTruthy();
    expect(within(suspended).getByText('Motif : Factures impayées')).toBeTruthy();
    expect(within(suspended).getByText('Statut précédent : Active')).toBeTruthy();
    expect(within(suspended).getByText('Sessions fermées : 2')).toBeTruthy();
    expect(within(suspended).getByText('41.250.3.9')).toBeTruthy();
    expect(within(suspended).getByRole('link', { name: "Ouvrir l'agence" }).getAttribute('href')).toBe(`/agencies/${agency.id}`);
    expect(within(lines().getByText('Agence modifiée').closest('tr') as HTMLElement).getByText('Ville : Rabat → Salé')).toBeTruthy();

    // A whole family, then one action of it.
    await user.selectOptions(field("Type d'action"), 'agency.');
    await waitFor(() => expect(lines().queryByText('Formule créée')).toBeNull());
    expect(location()).toBe('/journal?action=agency.');
    expect(screen.getByText('2 lignes')).toBeTruthy();
    await user.selectOptions(field("Type d'action"), 'agency.suspended');
    await waitFor(() => expect(lines().queryByText('Agence modifiée')).toBeNull());
    expect(server.callsTo('GET', '/audit-log').at(-1)?.query.get('action')).toBe('agency.suspended');

    // Who: every administrator is offered, by name.
    await user.selectOptions(field("Type d'action"), '');
    await user.selectOptions(field('Administrateur'), nadia.id);
    await waitFor(() => expect(lines().queryByText('Agence suspendue')).toBeNull());
    expect(lines().getByText('Agence modifiée')).toBeTruthy();
    expect(location()).toBe(`/journal?admin_id=${nadia.id}`);
  });

  it('filters by dates, and says when nothing matches', async () => {
    line({ at: '2027-02-10T08:00:00.000Z', action: 'admin.password_changed' });
    line({ at: '2027-03-05T09:00:00.000Z', action: 'admin.totp_enabled' });
    const { user, location } = startApp(server, '/journal?from=2027-03-01&to=2027-03-31');

    expect(await screen.findByText('1 ligne')).toBeTruthy();
    expect(lines().getByText("Application d'authentification reliée")).toBeTruthy();
    expect(lines().queryByText('Mot de passe changé')).toBeNull();
    expect(field('Du').value).toBe('2027-03-01');
    expect(field('Au').value).toBe('2027-03-31');
    const call = server.callsTo('GET', '/audit-log').at(-1);
    expect(call?.query.get('from')).toBe('2027-03-01');
    expect(call?.query.get('to')).toBe('2027-03-31');

    await user.type(screen.getByRole('searchbox'), 'personne{Enter}');
    expect(await screen.findByText('Aucune ligne ne correspond à ces filtres.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Effacer les filtres' }));
    expect(await screen.findByText('2 lignes')).toBeTruthy();
    expect(location()).toBe('/journal');
  });

  it("shows only an agency's lines when coming from its page", async () => {
    const atlas = server.addAgency({ trade_name: 'Atlas Évasion' });
    const safar = server.addAgency({ trade_name: 'Safar Baraka' });
    line({ action: 'agency.activated', target_type: 'agency', target_id: atlas.id });
    line({ action: 'subscription.created', target_type: 'agency_subscription', target_id: '00000000-0000-4000-8000-00000000aaaa', detail: { agency_id: atlas.id, plan_code: 'essentiel', price_minor: 49900, currency: 'MAD' } });
    line({ action: 'agency.closed', target_type: 'agency', target_id: safar.id, detail: { reason: 'Cessation' } });
    const { user, location } = startApp(server, `/journal?agency_id=${atlas.id}`);

    expect(await screen.findByText('Lignes de cette agence uniquement')).toBeTruthy();
    expect(await screen.findByText('2 lignes')).toBeTruthy();
    expect(lines().queryByText('Agence clôturée')).toBeNull();
    // Already about one agency: no link back to it on every line.
    expect(screen.queryByRole('link', { name: "Ouvrir l'agence" })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Voir toutes les agences' }));
    expect(await screen.findByText('3 lignes')).toBeTruthy();
    expect(lines().getByText('Agence clôturée')).toBeTruthy();
    expect(location()).toBe('/journal');
  });

  it('says so when the journal is empty', async () => {
    startApp(server, '/journal');
    expect(await screen.findByText('Aucune ligne au journal')).toBeTruthy();
  });
});
