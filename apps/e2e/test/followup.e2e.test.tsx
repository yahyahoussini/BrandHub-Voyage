// The screens that follow the work up (what customers owe, the to-do list, visas by departure, commissions to
// settle, supplier ratings, the journal), each against the real server: the lists, counts and sums they show are
// the ones the server works out, so a journey passes only when the screen and the server agree on every field.
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { field, findToast, makeBooking, makeDeparture, openApp, refusedByServer, requests, signInAs, type AgencyUser, type OpenedApp } from '../src/harness';

async function shellFor(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.findByRole('button', { name: `Mon compte : ${user.fullName}` });
  await app.settle();
}

async function openSection(app: OpenedApp, label: string): Promise<void> {
  const navigation = app.getByRole('navigation', { name: 'Navigation principale' });
  await app.user.click(within(navigation).getByRole('link', { name: label }));
  await app.settle();
}

/** The page's own part of the screen, without the shell around it. */
function page(app: OpenedApp) {
  return within(app.getByRole('main'));
}

/** What an element says, with the unbreakable spaces of amounts read as plain ones. */
function plain(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

/** The requests of one kind the page made, by the address without its query. */
function asked(method: string, path: string) {
  return requests().filter((exchange) => exchange.method === method && exchange.path.split('?')[0] === path);
}

function options(list: HTMLSelectElement): string[] {
  return Array.from(list.options, (option) => (option.textContent ?? '').trim());
}

describe('what customers still owe', () => {
  it('goes from the figure of the home page to the list of files, then to the till with the file chosen', async () => {
    const { agency, user } = await signInAs('cashier');
    const departure = await makeDeparture(agency, { title: 'Omra Rajab' });
    const { booking } = await makeBooking(agency, departure, [{ first_name: 'Nadia', last_name: 'Chraibi', cin: 'F402233', phone: '0661223344' }]);
    const onFile = await agency.tenant((db) => db.maybeOne<{ total_minor: number }>('SELECT total_minor::int AS total_minor FROM booking WHERE id = $1', [booking.id]));
    expect(onFile?.total_minor).toBe(1_770_000);

    const app = await openApp('/');
    await shellFor(app, user);
    // The whole file is still owed: the home page says so, and the figure leads to the files behind it.
    await app.user.click(await page(app).findByRole('link', { name: /Reste dû par les clients/ }));
    await app.findByRole('heading', { level: 1, name: 'Soldes clients' });
    expect(app.currentPath()).toBe('/balances');
    await app.settle();

    const list = page(app).getByRole('table', { name: 'Soldes clients' });
    const fileLink = within(list).getByRole('link', { name: booking.ref });
    expect(fileLink.getAttribute('href')).toBe(`/bookings/${booking.id}`);
    const line = fileLink.closest('tr') as HTMLElement;
    expect(plain(line)).toContain('Nadia Chraibi');
    expect(plain(line)).toContain(departure.departure.code);
    expect(plain(line)).toContain('Propriétaire Test');
    expect(plain(line)).toContain('17 700,00 DH');
    // The sums above the list are the server's, for every file that owes and not only the page shown.
    const sums = page(app).getByRole('region', { name: 'Totaux des soldes' });
    expect(plain(sums)).toContain('17 700 DH');
    expect(within(sums).getByText('1 dossier')).toBeTruthy();
    const answer = asked('GET', '/api/customer-balances').at(-1);
    expect(answer?.status).toBe(200);
    expect(answer?.responseBody).toMatchObject({ total: 1, totals: [{ currency: 'MAD', files: 1, balance_minor: 1_770_000 }] });

    // "Only the late files" is asked of the server and kept in the address, so the view can be sent to a colleague.
    await app.user.click(page(app).getByRole('checkbox', { name: 'Seulement les dossiers en retard' }));
    await waitFor(() => expect(app.currentPath()).toBe('/balances?late_only=1'));
    await app.settle();
    const late = asked('GET', '/api/customer-balances').at(-1);
    expect(late?.path).toContain('late_only=true');
    expect(late?.status).toBe(200);
    const lateBody = late?.responseBody as { total: number };
    if (lateBody.total === 0) expect(page(app).getByText('Aucun dossier en retard')).toBeTruthy();
    else expect(within(page(app).getByRole('table', { name: 'Soldes clients' })).getByRole('link', { name: booking.ref })).toBeTruthy();
    await app.user.click(page(app).getByRole('checkbox', { name: 'Seulement les dossiers en retard' }));
    await waitFor(() => expect(app.currentPath()).toBe('/balances'));
    await app.settle();

    // A search the server answers, by the customer's name.
    await app.user.type(page(app).getByRole('searchbox'), 'Personne Inconnue');
    expect(await page(app).findByText('Aucun dossier ne correspond')).toBeTruthy();
    await app.user.clear(page(app).getByRole('searchbox'));
    await app.user.type(page(app).getByRole('searchbox'), 'chraibi');
    await page(app).findByRole('link', { name: booking.ref });
    await app.settle();

    // From the line to the till, the file already chosen.
    await app.user.click(page(app).getByRole('link', { name: `Encaisser sur le dossier ${booking.ref}` }));
    await app.findByRole('heading', { name: 'Paiement reçu' });
    expect(app.currentPath()).toBe(`/payments/new?booking_id=${booking.id}`);
    await app.settle();
    expect(refusedByServer()).toEqual([]);
  });

  it('is not offered to somebody who may see neither payments nor reports', async () => {
    const { user } = await signInAs('guide');
    const app = await openApp('/balances');
    await shellFor(app, user);
    expect(await page(app).findByText('Accès refusé')).toBeTruthy();
    expect(within(app.getByRole('navigation', { name: 'Navigation principale' })).queryByRole('link', { name: 'Soldes clients' })).toBeNull();
    expect(asked('GET', '/api/customer-balances')).toEqual([]);
  });
});

describe('the to-do list', () => {
  it('writes a task for a colleague, hands another one over, and the journal tells both in words', async () => {
    const { agency, user } = await signInAs('owner');
    const colleague = await agency.user('sales_agent');
    const other = await agency.user('cashier');

    const app = await openApp('/');
    await shellFor(app, user);
    await openSection(app, 'À traiter');
    await app.findByRole('heading', { level: 1, name: 'À traiter' });

    // A task written for a colleague: the names come from the agency's people, the author first and chosen.
    await app.user.click(page(app).getByRole('button', { name: 'Nouvelle tâche' }));
    let dialog = within(await app.findByRole('dialog', { name: 'Nouvelle tâche' }));
    const assignee = field<HTMLSelectElement>(dialog, 'Assignée à');
    await waitFor(() => expect(options(assignee)).toEqual(['Personne (toute l’équipe la voit)', 'Propriétaire Test (moi)', 'Test cashier', 'Test sales_agent']));
    expect(assignee.value).toBe(user.userId);
    await app.user.type(field(dialog, 'Ce qu’il faut faire'), 'Rappeler le transporteur');
    await app.user.selectOptions(assignee, colleague.userId);
    await app.user.click(dialog.getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() => expect(app.queryByRole('dialog')).toBeNull());
    await app.settle();
    const written = await agency.tenant((db) => db.maybeOne("SELECT kind, status, assigned_to, created_by FROM work_item WHERE title = 'Rappeler le transporteur'"));
    expect(written).toMatchObject({ kind: 'task', status: 'open', assigned_to: colleague.userId, created_by: user.userId });

    // A task of my own, then handed to somebody else from its actions.
    await app.user.click(page(app).getByRole('button', { name: 'Nouvelle tâche' }));
    dialog = within(await app.findByRole('dialog', { name: 'Nouvelle tâche' }));
    await app.user.type(field(dialog, 'Ce qu’il faut faire'), 'Vérifier les badges');
    await app.user.click(dialog.getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() => expect(app.queryByRole('dialog')).toBeNull());
    await app.settle();
    await app.user.click(await page(app).findByRole('button', { name: 'Actions pour « Vérifier les badges »' }));
    await app.user.click(await app.findByRole('menuitem', { name: 'Confier à un collègue…' }));
    dialog = within(await app.findByRole('dialog', { name: 'Confier « Vérifier les badges »' }));
    const receiver = field<HTMLSelectElement>(dialog, 'Confier à');
    // I already have it: only the others are offered.
    await waitFor(() => expect(options(receiver)).toEqual(['Choisir un collègue', 'Test cashier', 'Test sales_agent']));
    await app.user.selectOptions(receiver, other.userId);
    await app.user.click(dialog.getByRole('button', { name: 'Confier' }));
    await findToast('Tâche confiée à Test cashier');
    await app.settle();
    const handed = await agency.tenant((db) => db.maybeOne("SELECT assigned_to FROM work_item WHERE title = 'Vérifier les badges'"));
    expect(handed).toMatchObject({ assigned_to: other.userId });
    expect(asked('POST', '/api/work-items').map((exchange) => exchange.status)).toEqual([200, 200]);
    expect(requests().filter((exchange) => exchange.method === 'POST' && /^\/api\/work-items\/[^/]+\/assign$/.test(exchange.path)).map((exchange) => exchange.status)).toEqual([200]);

    // The journal names what happened with the server's own words, in the reader's language.
    await app.goto('/settings/journal');
    await app.findByRole('heading', { level: 1, name: 'Journal' });
    await app.settle();
    const journal = page(app).getByRole('table');
    expect(within(journal).getAllByText('Tâche créée').length).toBe(2);
    expect(within(journal).getAllByText('Tâche attribuée').length).toBe(1);
    expect(refusedByServer()).toEqual([]);
  });
});

describe('visas by departure', () => {
  it('shows each departure being prepared with what its travellers still lack, from one answer of the visa module', async () => {
    const { agency, user } = await signInAs('operations');
    const departure = await makeDeparture(agency, { title: 'Omra Ramadan' });
    await makeBooking(agency, departure, [
      { first_name: 'Hassan', last_name: 'Ouazzani', cin: 'G503344' },
      { first_name: 'Latifa', last_name: 'Ouazzani', cin: 'G503345' },
    ]);

    const app = await openApp('/');
    await shellFor(app, user);
    await openSection(app, 'Visas');
    await app.findByRole('heading', { level: 1 });
    await app.settle();

    const answers = asked('GET', '/api/visa-progress');
    expect(answers.map((exchange) => exchange.status)).toEqual([200]);
    expect(answers[0]?.responseBody).toMatchObject({ total: 1, items: [{ departure: { id: departure.departure.id, code: departure.departure.code }, travellers_without_case: 2 }] });
    // Nothing is read from the departures module, and no departure is asked for one by one.
    expect(asked('GET', '/api/departures')).toEqual([]);
    expect(requests().filter((exchange) => /^\/api\/departures\/[^/]+\/visas/.test(exchange.path))).toEqual([]);

    const line = page(app).getByRole('row', { name: new RegExp(departure.departure.code) });
    expect(plain(line)).toContain('Omra Ramadan');
    expect(within(line).getByText('Pas de date limite')).toBeTruthy();
    // Two confirmed travellers and no request yet, and the Umrah chain of the departure is not complete: both are said.
    expect(within(line).getByText('2 sans dossier')).toBeTruthy();
    expect(within(line).getByText('Chaîne Omra incomplète')).toBeTruthy();

    // A search nothing answers, said in words.
    await app.user.type(page(app).getByRole('searchbox'), 'zzzz');
    await waitFor(() => expect(asked('GET', '/api/visa-progress').at(-1)?.path).toContain('q=zzzz'));
    await app.settle();
    expect(asked('GET', '/api/visa-progress').at(-1)?.responseBody).toMatchObject({ total: 0, items: [] });
    expect(page(app).queryByRole('row', { name: new RegExp(departure.departure.code) })).toBeNull();

    // Back to the departure, and into its visas from its line.
    await app.user.clear(page(app).getByRole('searchbox'));
    await app.user.click(await page(app).findByRole('row', { name: new RegExp(departure.departure.code) }));
    await waitFor(() => expect(app.currentPath()).toBe(`/visa/${departure.departure.id}`));
    await app.settle();
    expect(refusedByServer()).toEqual([]);
  });
});

describe('commissions and supplier ratings', () => {
  it('open on what the server adds up, with nothing to settle and nobody rated in a new agency', async () => {
    const { user } = await signInAs('accountant');
    const app = await openApp('/commissions?tab=due');
    await shellFor(app, user);
    expect(await page(app).findByText('Rien à régler')).toBeTruthy();
    expect(asked('GET', '/api/commission-entries/due').map((exchange) => exchange.status)).toEqual([200]);
    expect(asked('GET', '/api/commission-entries/due')[0]?.responseBody).toMatchObject({ items: [], total: 0 });

    await app.goto('/quality/supplier-reviews');
    await app.findByRole('heading', { level: 1 });
    await app.settle();
    const ranking = asked('GET', '/api/supplier-reviews/ranking');
    expect(ranking.length).toBeGreaterThan(0);
    expect(ranking.map((exchange) => exchange.status)).toEqual(ranking.map(() => 200));
    expect(ranking.at(-1)?.responseBody).toMatchObject({ items: [], total: 0 });
    expect(refusedByServer()).toEqual([]);
  });
});
