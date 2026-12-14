// Importing a list from an Excel file against the real server: a departure's traveller list becomes people and quote
// files, a customer list completes the record of a person the agency already knows, and a file the program cannot
// read is refused in words. The files are the server tests' own (apps/server/test/fixtures/import, fictional people).
import fs from 'node:fs';
import path from 'node:path';
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { findToast, makeDeparture, makePerson, openApp, refusedByServer, signInAs } from '../src/harness';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** One of the committed spreadsheets, as the file a person would pick on their computer. */
function spreadsheet(fixture: string, name: string, type = XLSX): File {
  return new File([fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'test', 'fixtures', 'import', fixture))], name, { type });
}

const picker = () => document.querySelector('input[type="file"]') as HTMLInputElement;

/** What an element says, with every run of spaces read as one plain space. */
function plain(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

describe('importing a list from Excel', () => {
  it("turns a departure's traveller list into people and one quote file per family", async () => {
    const { agency } = await signInAs('owner');
    const dep = await makeDeparture(agency, { title: 'Omra Rajab' });
    const departureId: string = dep.departure.id;

    // 1. From the departure, to the import page that knows which departure it is for.
    const app = await openApp(`/departures/${departureId}`);
    await app.user.click(await app.findByRole('link', { name: 'Importer des voyageurs' }));
    await app.findByRole('heading', { level: 1, name: 'Importer une liste de voyageurs' });
    await app.findByText(`Départ ${dep.departure.code} · Omra Rajab`);
    await app.findByText('Aucun import pour le moment');

    // 2. The file goes up; the program has matched its columns and asks only what the list does not say.
    await app.user.upload(picker(), spreadsheet('liste-depart.xlsx', 'liste omra rajab.xlsx'));
    await app.findByRole('heading', { level: 1, name: 'liste omra rajab.xlsx' });
    expect(app.currentPath()).toMatch(/^\/customers\/import\/[0-9a-f-]{36}$/);
    const importId = app.currentPath().split('/').pop() as string;
    await app.findByRole('table', { name: 'À quoi correspond chaque colonne ?' });
    // Nothing is written before the person confirms.
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(0);
    await app.user.selectOptions(app.getByLabelText('Formule'), 'Économique');
    await app.user.click(app.getByRole('button', { name: 'Vérifier les lignes' }));

    // 3. Every line as understood, with its seat and what the list asks of the departure.
    const lines = await app.findByRole('table', { name: 'Lignes du fichier' });
    expect(within(lines).getAllByRole('row')).toHaveLength(1 + 7);
    expect(plain(lines)).toContain('Rachid SQALLI HOUSSAINI');
    expect(plain(document.body)).toContain('Dossiers à ouvrir');
    await app.user.click(app.getByRole('button', { name: 'Importer' }));
    const ask = within(await app.findByRole('alertdialog', { name: 'Importer cette liste ?' }));
    expect(plain(await ask.findByText(/nouvelles fiches/))).toContain('7 nouvelles fiches');
    await app.user.click(ask.getByRole('button', { name: 'Importer' }));
    await findToast('Import terminé');

    // 4. The result: three files on the departure, each a link, and the people line by line.
    const files = await app.findByRole('table', { name: 'Dossiers ouverts sur le départ' });
    expect(within(files).getAllByRole('row')).toHaveLength(1 + 3);
    const done = await app.findByRole('table', { name: 'Ligne par ligne' });
    await waitFor(() => expect(within(done).getAllByRole('row')).toHaveLength(1 + 7));
    await app.settle();
    expect(refusedByServer()).toEqual([]);

    // In the database: seven people, three quote files that came from this import, seven travellers on them.
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(7);
    const bookings = await agency.tenant((db) => db.query<{ status: string; source: string | null; travellers: number }>("SELECT b.status, b.source, (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id AND t.status = 'active') AS travellers FROM booking b WHERE b.departure_id = $1 ORDER BY b.created_at, b.ref", [departureId]));
    expect(bookings.map((booking) => [booking.status, booking.source])).toEqual([['quote', 'import'], ['quote', 'import'], ['quote', 'import']]);
    expect(bookings.reduce((sum, booking) => sum + booking.travellers, 0)).toBe(7);
    expect(await agency.tenant((db) => db.scalar('SELECT status FROM person_import WHERE id = $1', [importId]))).toBe('confirmed');

    // 5. After a reload the import still reads as done, and the list of imports says what it made.
    await app.reload();
    await app.findByRole('table', { name: 'Dossiers ouverts sur le départ' });
    expect(app.queryByRole('button', { name: 'Importer' })).toBeNull();
    await app.goto('/customers/import');
    const history = await app.findByRole('table', { name: 'Imports' });
    expect(plain(history)).toContain('liste omra rajab.xlsx');
    expect(plain(history)).toContain('7 créés · 0 complétés');
    expect(plain(history)).toContain(dep.departure.code);

    // The same list sent a second time recognises everyone and books nobody twice.
    await app.goto(`/customers/import?departure_id=${departureId}`);
    await app.findByText(`Départ ${dep.departure.code} · Omra Rajab`);
    await app.user.upload(picker(), spreadsheet('liste-depart.xlsx', 'liste omra rajab (2).xlsx'));
    await app.findByRole('heading', { level: 1, name: 'liste omra rajab (2).xlsx' });
    await app.user.selectOptions(await app.findByLabelText('Formule'), 'Économique');
    await app.user.click(app.getByRole('button', { name: 'Vérifier les lignes' }));
    const again = await app.findByRole('table', { name: 'Lignes du fichier' });
    expect(within(again).getAllByText(/Voyage déjà sur ce départ, dossier/)).toHaveLength(7);
    await app.settle();
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(7);
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM booking WHERE departure_id = $1', [departureId]))).toBe(3);
  });

  it('completes the record of a customer the agency already knows, and creates the others', async () => {
    const { agency } = await signInAs('owner');
    // Known by the CIN the list also carries, with no city and no Arabic name yet.
    const known = await makePerson(agency, { first_name: 'Ahmed', last_name: 'Benali', cin: 'BE100101', birth_date: '1965-03-12', phone: '0600000101', city: null });

    const app = await openApp('/customers');
    await app.user.click(await app.findByRole('link', { name: 'Importer' }));
    await app.findByRole('heading', { level: 1, name: 'Importer une liste de clients' });
    await app.user.upload(picker(), spreadsheet('clients-agence.xlsx', 'Clients 2026.xlsx'));
    await app.findByRole('heading', { level: 1, name: 'Clients 2026.xlsx' });
    await app.findByRole('table', { name: 'À quoi correspond chaque colonne ?' });
    await app.user.click(app.getByRole('button', { name: 'Vérifier les lignes' }));

    const lines = await app.findByRole('table', { name: 'Lignes du fichier' });
    expect(plain(lines)).toContain('Même CIN');
    // The line of the known person completes that record: no second record with the same CIN is offered.
    const decision = (await app.findByLabelText('Décision pour la ligne 4')) as HTMLSelectElement;
    expect(within(decision).queryByRole('option', { name: 'Créer une nouvelle fiche' })).toBeNull();
    expect(plain(decision.selectedOptions[0] as HTMLElement)).toContain('Compléter la fiche de Ahmed Benali');
    await app.user.click(app.getByRole('button', { name: 'Importer' }));
    const ask = within(await app.findByRole('alertdialog', { name: 'Importer cette liste ?' }));
    await app.user.click(ask.getByRole('button', { name: 'Importer' }));
    await findToast('Import terminé');
    const done = await app.findByRole('table', { name: 'Ligne par ligne' });
    await waitFor(() => expect(plain(done)).toContain('Fiche complétée'));
    await app.settle();
    expect(refusedByServer()).toEqual([]);

    // Still one Ahmed Benali with that CIN: his empty fields are filled, what he had is kept.
    const ahmed = await agency.tenant((db) => db.query<{ id: string; city: string | null; first_name_ar: string | null; phone: string | null }>("SELECT id, city, first_name_ar, phone FROM person WHERE cin = 'BE100101'"));
    expect(ahmed).toHaveLength(1);
    expect(ahmed[0]).toMatchObject({ id: known.id, city: 'Fès', first_name_ar: 'أحمد', phone: known.phone });
    // Eight other people of the list are new; the two unreadable lines wrote nothing.
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(9);
    expect(plain(done)).toContain('En erreur');

    // The customers list now shows them.
    await app.user.click(app.getByRole('link', { name: 'Voir les clients' }));
    await app.findByRole('heading', { level: 1, name: 'Clients' });
    await app.findByText(/EL IDRISSI/);
  });

  it('refuses an old Excel file in words, and keeps nothing of it', async () => {
    const { agency } = await signInAs('owner');
    const app = await openApp('/customers/import');
    await app.findByText('Aucun import pour le moment');
    await app.user.upload(picker(), spreadsheet('ancien-excel.xls', 'clients 2019.xls', 'application/vnd.ms-excel'));
    await app.findByText(/ancien fichier Excel \(\.xls\)/);
    await app.settle();
    expect(app.currentPath()).toBe('/customers/import');
    expect(refusedByServer().map((exchange) => [exchange.method, exchange.path.split('?')[0], exchange.status])).toEqual([['POST', '/api/person-imports', 422]]);
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM person_import'))).toBe(0);
    expect(await agency.tenant((db) => db.scalar("SELECT count(*)::int FROM attachment WHERE entity_type = 'person_import'"))).toBe(0);
  });
});
