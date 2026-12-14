// Journeys through the screens the agencies work in, each driven by its visible French labels against the real server.
// A journey passes only when the screen did the work: what the person sees, what the server recorded.
// A screen that is missing or broken is an `it.todo` saying why, never a passing test.
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { field, findField, findToast, makeBooking, makeDeparture, makePerson, openApp, requests, signInAs, type AgencyUser, type E2EAgency, type OpenedApp } from '../src/harness';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

async function shellFor(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.findByRole('button', { name: `Mon compte : ${user.fullName}` });
  await app.settle();
}

/** Follows an entry of the main navigation, the way a person moves between sections. */
async function openSection(app: OpenedApp, label: string): Promise<void> {
  const navigation = app.getByRole('navigation', { name: 'Navigation principale' });
  await app.user.click(within(navigation).getByRole('link', { name: label }));
  await app.settle();
}

/** The page's own part of the screen, without the shell around it. */
function page(app: OpenedApp) {
  return within(app.getByRole('main'));
}

async function type(app: OpenedApp, label: string, text: string): Promise<void> {
  const box = field(app, label);
  await app.user.clear(box);
  await app.user.type(box, text);
}

/** A name exactly as written here, whatever kind of space the screen puts between the words (amounts use unbreakable ones). */
function spaced(text: string): RegExp {
  return new RegExp(`^${text.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}$`);
}

/** Picks a line of a list by the words it shows (amounts are written with unbreakable spaces, typed here as plain ones). */
async function choose(app: OpenedApp, label: string, optionText: string): Promise<void> {
  const list = field<HTMLSelectElement>(app, label);
  const plain = (text: string | null): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const option = Array.from(list.options).find((candidate) => plain(candidate.textContent) === optionText);
  expect(option, `"${label}" offers: ${Array.from(list.options, (candidate) => plain(candidate.textContent)).join(' | ')}`).toBeDefined();
  await app.user.selectOptions(list, option as HTMLOptionElement);
}

/** What the page sent and what the server answered, for one kind of request. */
function exchanges(method: string, path: string | RegExp) {
  return requests().filter((exchange) => exchange.method === method && (typeof path === 'string' ? exchange.path === path : path.test(exchange.path)));
}

interface CustomerCard {
  firstName: string;
  lastName: string;
  cin: string;
  phone: string;
}

/** Fills the "Nouveau client" form the way an agent does at the counter, and sends it. */
async function fillNewCustomer(app: OpenedApp, customer: CustomerCard): Promise<void> {
  await app.findByRole('heading', { level: 1, name: 'Nouveau client' });
  await type(app, 'Prénom', customer.firstName);
  await type(app, 'Nom', customer.lastName);
  await type(app, 'CIN', customer.cin);
  await type(app, 'Téléphone', customer.phone);
}

async function personRow(agency: E2EAgency, cin: string): Promise<Record<string, unknown> | null> {
  return agency.tenant((db) =>
    db.maybeOne('SELECT id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date::text AS birth_date, nationality, cin, phone, city, marketing_consent FROM person WHERE cin = $1', [cin]),
  );
}

describe('create a customer', () => {
  it('records a person from the counter form and shows their file, their passport and their line in the list', async () => {
    const { agency, user } = await signInAs('sales_agent');
    const app = await openApp('/');
    await shellFor(app, user);

    await openSection(app, 'Clients');
    await app.findByRole('heading', { level: 1, name: 'Clients' });
    expect(page(app).getByText('Aucun client enregistré')).toBeTruthy();

    await app.user.click(page(app).getAllByRole('link', { name: 'Nouveau client' })[0] as HTMLElement);
    await app.findByRole('heading', { level: 1, name: 'Nouveau client' });
    expect(app.currentPath()).toBe('/customers/new');

    // An empty form is refused in words, before anything is asked of the server.
    await app.user.click(app.getByRole('button', { name: 'Enregistrer le client' }));
    expect(await app.findByText(/Certains champs sont à corriger/)).toBeTruthy();
    expect(app.getAllByText('Ce champ est obligatoire').length).toBe(2);
    expect(exchanges('POST', '/api/persons')).toEqual([]);

    // "Mme" says the sex: the two fields follow each other.
    await choose(app, 'Civilité', 'Mme');
    expect((app.getByRole('radio', { name: 'Femme' }) as HTMLInputElement).checked).toBe(true);

    await fillNewCustomer(app, { firstName: 'Khadija', lastName: 'El Amrani', cin: 'BE123456', phone: '0661234567' });
    await type(app, 'Prénom en arabe', 'خديجة');
    await type(app, 'Nom en arabe', 'العمراني');
    await type(app, 'Date de naissance', '1988-04-17');
    await type(app, 'Ville', 'Fès');
    await type(app, 'N° de passeport', 'AB1234567');
    await type(app, "Date d'expiration", '2031-05-20');
    expect(field<HTMLSelectElement>(app, 'Nationalité').value).toBe('MAR');

    await app.user.click(app.getByRole('button', { name: 'Enregistrer le client' }));
    await findToast('Khadija El Amrani est enregistré(e).', { tone: 'ok' });
    await waitFor(() => expect(app.currentPath()).toMatch(new RegExp(`^/customers/${UUID}$`)));
    await app.settle();

    // One request recorded her, and the server said yes.
    expect(exchanges('POST', '/api/persons').map((exchange) => exchange.status)).toEqual([200]);
    const row = await personRow(agency, 'BE123456');
    expect(row).toMatchObject({
      civility: 'MME',
      sex: 'F',
      first_name: 'Khadija',
      last_name: 'El Amrani',
      first_name_ar: 'خديجة',
      last_name_ar: 'العمراني',
      birth_date: '1988-04-17',
      cin: 'BE123456',
      phone: '+212661234567',
      city: 'Fès',
      marketing_consent: false,
    });
    expect(app.currentPath()).toBe(`/customers/${String(row?.id)}`);

    // Her file: the name in both scripts, what was typed, and the passport among her documents.
    await app.findByRole('heading', { level: 1, name: 'Khadija El Amrani' });
    const file = page(app);
    expect(file.getByText('خديجة العمراني')).toBeTruthy();
    expect(file.getByText('BE123456')).toBeTruthy();
    // The server keeps the number in its international form, and the file shows it that way.
    expect(file.getByText('+212661234567')).toBeTruthy();
    expect(file.getByText('Fès')).toBeTruthy();
    expect(file.getByText('Mme')).toBeTruthy();
    expect(await file.findByText('AB1234567')).toBeTruthy();

    // Back in the list she is the only person, and the search finds her by CIN and by nothing else.
    await openSection(app, 'Clients');
    await app.findByRole('heading', { level: 1, name: 'Clients' });
    expect(await page(app).findByText('Khadija El Amrani')).toBeTruthy();
    expect(page(app).getByText('1 personne')).toBeTruthy();
    const search = app.getByRole('searchbox', { name: 'Nom, téléphone, CIN ou n° de passeport' });
    await app.user.type(search, 'be123456');
    await waitFor(() => expect(exchanges('GET', /^\/api\/persons\?.*q=be123456/).length).toBeGreaterThan(0));
    await app.settle();
    expect(page(app).getByText('Khadija El Amrani')).toBeTruthy();
    await app.user.clear(search);
    await app.user.type(search, 'personne inconnue');
    expect(await page(app).findByText('Aucune personne ne correspond à cette recherche ou à ces filtres.')).toBeTruthy();
    expect(page(app).queryByText('Khadija El Amrani')).toBeNull();
  });

  it('stops on the look-alike when the same CIN is typed again, and opens the existing file instead', async () => {
    const { agency, user } = await signInAs('sales_agent');
    const app = await openApp('/customers/new');
    await shellFor(app, user);
    await fillNewCustomer(app, { firstName: 'Youssef', lastName: 'Bennani', cin: 'K445566', phone: '0670112233' });
    await app.user.click(app.getByRole('button', { name: 'Enregistrer le client' }));
    await findToast('Youssef Bennani est enregistré(e).', { tone: 'ok' });
    const first = await personRow(agency, 'K445566');
    expect(first).not.toBeNull();

    // Somebody at another desk types the same card for "a new customer".
    await app.goto('/customers/new');
    await fillNewCustomer(app, { firstName: 'Youssef', lastName: 'Benani', cin: 'K445566', phone: '0670112233' });
    await app.user.click(app.getByRole('button', { name: 'Enregistrer le client' }));

    const dialog = within(await app.findByRole('dialog', { name: 'Cette personne existe peut-être déjà' }));
    expect(dialog.getByText(/Une fiche porte déjà cette CIN/)).toBeTruthy();
    expect(dialog.getByText('Youssef Bennani')).toBeTruthy();
    expect(dialog.getByText('Même CIN')).toBeTruthy();
    // Two persons never share a CIN: the page does not offer to insist.
    expect(dialog.queryByRole('button', { name: 'Créer quand même' })).toBeNull();
    expect(exchanges('POST', '/api/persons').map((exchange) => exchange.status)).toEqual([200, 409]);

    await app.user.click(dialog.getByRole('link', { name: 'Ouvrir la fiche' }));
    await app.findByRole('heading', { level: 1, name: 'Youssef Bennani' });
    expect(app.currentPath()).toBe(`/customers/${String(first?.id)}`);
    const count = await agency.tenant((db) => db.maybeOne('SELECT count(*)::int AS n FROM person WHERE cin = $1', ['K445566']));
    expect(count).toEqual({ n: 1 });
  });
});

describe('create a supplier and a hotel', () => {
  it('records a transport company from its form, then a hotel in Madinah that is bought through a supplier', async () => {
    const { agency, user } = await signInAs('operations');
    const app = await openApp('/');
    await shellFor(app, user);

    // The agency has no supplier yet: the list says so and offers the form.
    await openSection(app, 'Fournisseurs');
    await app.findByRole('heading', { level: 1, name: 'Fournisseurs' });
    expect(await page(app).findByText('Aucun fournisseur enregistré')).toBeTruthy();
    await app.user.click(app.getAllByRole('button', { name: 'Nouveau fournisseur' })[0] as HTMLElement);
    let dialog = within(await app.findByRole('dialog'));

    // Nothing typed: the two fields a supplier cannot do without say so, nothing is sent.
    await app.user.click(dialog.getByRole('button', { name: 'Créer le fournisseur' }));
    expect(dialog.getAllByText('Ce champ est obligatoire').length).toBe(2);
    expect(exchanges('POST', '/api/suppliers')).toEqual([]);

    await app.user.selectOptions(dialog.getByLabelText(/^Type/), 'Transporteur');
    await app.user.type(dialog.getByLabelText(/^Nom/), 'Autocars Atlas Essai');
    await app.user.type(dialog.getByLabelText(/^Pays/), 'ma');
    await app.user.type(dialog.getByLabelText(/^E-mail/), 'Reservation@Autocars-Atlas.example.test');
    await app.user.click(dialog.getByRole('button', { name: 'Créer le fournisseur' }));
    await findToast('« Autocars Atlas Essai » est créé.', { tone: 'ok' });

    expect(exchanges('POST', '/api/suppliers').map((exchange) => exchange.status)).toEqual([200]);
    const transport = await agency.tenant((db) => db.maybeOne('SELECT id, kind, name, country, email, default_currency, is_active FROM supplier WHERE name = $1', ['Autocars Atlas Essai']));
    // The country is stored in capitals and the address in small letters, whatever was typed.
    expect(transport).toMatchObject({ kind: 'transport', name: 'Autocars Atlas Essai', country: 'MA', email: 'reservation@autocars-atlas.example.test', default_currency: 'MAD', is_active: true });
    // The page opens the record just created.
    await app.findByRole('heading', { level: 1, name: 'Autocars Atlas Essai' });
    expect(app.currentPath()).toBe(`/suppliers/${String(transport?.id)}`);
    expect(page(app).getAllByText('Transporteur').length).toBeGreaterThan(0);

    // A second supplier, the hotel group the rooms are bought from.
    await openSection(app, 'Fournisseurs');
    await page(app).findByText('Autocars Atlas Essai');
    await app.user.click(app.getAllByRole('button', { name: 'Nouveau fournisseur' })[0] as HTMLElement);
    dialog = within(await app.findByRole('dialog'));
    await app.user.selectOptions(dialog.getByLabelText(/^Type/), 'Hôtel');
    await app.user.type(dialog.getByLabelText(/^Nom/), 'Dar Taiba Groupe Essai');
    await app.user.type(dialog.getByLabelText(/^Pays/), 'sa');
    await app.user.click(dialog.getByRole('button', { name: 'Créer le fournisseur' }));
    await findToast('« Dar Taiba Groupe Essai » est créé.', { tone: 'ok' });
    await app.findByRole('heading', { level: 1, name: 'Dar Taiba Groupe Essai' });
    const group = await agency.tenant((db) => db.maybeOne('SELECT id, kind, country FROM supplier WHERE name = $1', ['Dar Taiba Groupe Essai']));
    expect(group).toMatchObject({ kind: 'hotel', country: 'SA' });

    // The hotel itself, in Madinah, 400 metres from the Haram.
    await openSection(app, 'Hôtels');
    await app.findByRole('heading', { level: 1, name: 'Hôtels' });
    await app.user.click((await app.findAllByRole('button', { name: 'Nouvel hôtel' }))[0] as HTMLElement);
    dialog = within(await app.findByRole('dialog'));
    await app.user.type(dialog.getByLabelText(/^Nom/), 'Dar Taiba Essai');
    await app.user.type(dialog.getByLabelText(/^Ville/), 'Madinah');
    // A distance is a whole number of metres: "3,5" is refused in words and nothing is sent.
    await app.user.type(dialog.getByLabelText(/^Distance au Haram/), '3,5');
    await app.user.click(dialog.getByRole('button', { name: 'Créer l’hôtel' }));
    expect(await dialog.findByText('Saisissez un nombre entier de mètres entre 0 et 100 000.')).toBeTruthy();
    expect(exchanges('POST', '/api/hotels')).toEqual([]);
    await app.user.clear(dialog.getByLabelText(/^Distance au Haram/));
    await app.user.type(dialog.getByLabelText(/^Distance au Haram/), '400');
    // The supplier is searched by its name, among the ones just recorded.
    await app.user.type(dialog.getByRole('combobox', { name: /^Fournisseur/ }), 'Taiba');
    await app.user.click(await app.findByRole('option', { name: /Dar Taiba Groupe Essai/ }));
    await app.user.click(dialog.getByRole('button', { name: 'Créer l’hôtel' }));
    await findToast('« Dar Taiba Essai » est créé.', { tone: 'ok' });

    expect(exchanges('POST', '/api/hotels').map((exchange) => exchange.status)).toEqual([200]);
    const hotel = await agency.tenant((db) => db.maybeOne('SELECT name, city, country, distance_m::int AS distance_m, stars, supplier_id, is_active FROM hotel WHERE name = $1', ['Dar Taiba Essai']));
    expect(hotel).toMatchObject({ name: 'Dar Taiba Essai', city: 'Madinah', country: 'SA', distance_m: 400, stars: null, supplier_id: group?.id, is_active: true });

    // After a reload the list still shows the hotel, read from the server.
    await app.reload();
    await shellFor(app, user);
    expect(await page(app).findByText('Dar Taiba Essai')).toBeTruthy();
    expect(page(app).getAllByText('Madinah').length).toBeGreaterThan(0);
  });
});

describe('create a departure with a price grid', () => {
  it('creates an Umrah departure, gives it a formula and fills the grid of its prices', async () => {
    const { agency, user } = await signInAs('operations');
    const app = await openApp('/');
    await shellFor(app, user);
    await openSection(app, 'Départs');
    await app.findByRole('heading', { level: 1, name: 'Départs' });
    expect(await page(app).findByText("Aucun départ pour l'instant")).toBeTruthy();
    await app.user.click(page(app).getAllByRole('link', { name: 'Nouveau départ' })[0] as HTMLElement);
    await app.findByRole('heading', { level: 1, name: 'Nouveau départ' });

    // An empty form is refused in words, before anything is asked of the server.
    await app.user.click(app.getByRole('button', { name: 'Créer le départ' }));
    expect((await app.findAllByText('Ce champ est obligatoire')).length).toBeGreaterThan(0);
    expect(exchanges('POST', '/api/departures')).toEqual([]);

    await app.user.click(app.getByRole('radio', { name: 'Omra' }));
    await type(app, 'Code', 'omra-chaabane-27');
    await type(app, 'Titre', 'Omra Chaabane 2027');
    await type(app, 'Départ', '2027-01-20');
    await type(app, 'Retour', '2027-02-03');
    await type(app, 'Capacité', '45');
    await app.user.click(app.getByRole('button', { name: 'Créer le départ' }));
    await findToast('Le départ OMRA-CHAABANE-27 est créé', { tone: 'ok' });
    await waitFor(() => expect(app.currentPath()).toMatch(new RegExp(`^/departures/${UUID}`)));
    await app.settle();

    expect(exchanges('POST', '/api/departures').map((exchange) => exchange.status)).toEqual([200]);
    const departure = await agency.tenant((db) => db.maybeOne("SELECT id, kind, code, title, departs_on::text AS departs_on, returns_on::text AS returns_on, capacity::int AS capacity, status FROM departure WHERE code = 'OMRA-CHAABANE-27'"));
    expect(departure).toMatchObject({ kind: 'umrah', title: 'Omra Chaabane 2027', departs_on: '2027-01-20', returns_on: '2027-02-03', capacity: 45 });
    expect(app.currentPath().startsWith(`/departures/${String(departure?.id)}`)).toBe(true);

    // A formula first: the grid has one line per formula.
    const parts = within(await app.findByRole('tablist', { name: 'Parties du départ' }));
    await app.user.click(parts.getByRole('tab', { name: /^Formules/ }));
    await app.user.click(await app.findByRole('button', { name: 'Ajouter une formule' }));
    const dialog = within(await app.findByRole('dialog', { name: 'Ajouter une formule' }));
    await app.user.type(field(dialog, 'Code'), 'eco');
    await app.user.type(field(dialog, 'Nom'), 'Économique');
    await app.user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    await findToast('Modifications enregistrées', { tone: 'ok' });
    await app.settle();
    expect(await page(app).findByText('Économique')).toBeTruthy();

    // The grid: an adult in a double room and in a room of four, and a child without a bed.
    await app.user.click(parts.getByRole('tab', { name: /^Grille de prix/ }));
    const double = await app.findByRole('textbox', { name: /^ECO · Adulte · Double/ });
    await app.user.type(double, '19900');
    await app.user.type(app.getByRole('textbox', { name: /^ECO · Adulte · Quadruple/ }), '17 700,00');
    await app.user.type(app.getByRole('textbox', { name: /^ECO · Enfant sans lit/ }), '11000');
    await app.user.click(app.getByRole('button', { name: 'Enregistrer la grille' }));
    await findToast('Grille de prix enregistrée', { tone: 'ok' });
    await app.settle();

    const prices = await agency.tenant((db) =>
      db.maybeOne(
        `SELECT coalesce(json_agg(json_build_object('tier', t.code, 'pax', p.pax_type, 'beds', p.occupancy, 'minor', p.price_minor::int) ORDER BY p.pax_type, p.occupancy), '[]'::json) AS grid
           FROM departure_price p JOIN departure_tier t ON t.id = p.tier_id WHERE p.departure_id = $1`,
        [departure?.id],
      ),
    );
    expect(prices?.grid).toEqual([
      { tier: 'ECO', pax: 'adult', beds: 2, minor: 1990000 },
      { tier: 'ECO', pax: 'adult', beds: 4, minor: 1770000 },
      { tier: 'ECO', pax: 'child_no_bed', beds: 0, minor: 1100000 },
    ]);

    // After a reload the grid shows what was saved, written the way amounts are written here.
    await app.reload();
    await shellFor(app, user);
    const reloaded = await app.findByRole('textbox', { name: /^ECO · Adulte · Double/ });
    expect((reloaded as HTMLInputElement).value.replace(/\s/g, ' ')).toBe('19 900,00');
    expect((app.getByRole('textbox', { name: /^ECO · Adulte · Triple/ }) as HTMLInputElement).value).toBe('');
  });
});

describe('create a booking on it', () => {
  it('sells a place on an open departure as a quote, at the price the server computes, and lands on the file of that quote', async () => {
    const { agency, user } = await signInAs('sales_agent');
    // The departure (two formulas, a full price grid) and the customer are already on the server: their own screens have their own journeys.
    const { departure, tiers } = await makeDeparture(agency, { title: 'Omra Ramadan' });
    const customer = await makePerson(agency, { first_name: 'Rachid', last_name: 'Tazi', cin: 'T778899', phone: '0662001122', birth_date: '1979-02-03' });
    const economy = tiers[0] as { id: string };

    const app = await openApp('/');
    await shellFor(app, user);
    await openSection(app, 'Nouvelle vente');
    await app.findByRole('heading', { level: 1, name: 'Nouvelle vente' });

    // Step 1, what is sold. Nothing chosen: the step says so and stays.
    await app.user.click(app.getByRole('button', { name: 'Continuer' }));
    expect(await app.findByText('Choisissez le type de vente.')).toBeTruthy();
    await app.user.click(app.getByRole('radio', { name: /^Omra/ }));

    const departureBox = await findField(app, 'Départ');
    await app.user.type(departureBox, departure.code);
    await app.user.click(await app.findByRole('option', { name: new RegExp(departure.code) }));
    await findField(app, 'Formule');
    await choose(app, 'Formule', 'Économique');
    // The grid of the formula, as the departure sells it.
    expect(await page(app).findByText('Prix de la formule')).toBeTruthy();
    expect(page(app).getAllByText('17 700,00 DH').length).toBeGreaterThan(0);
    await app.user.click(app.getByRole('button', { name: 'Continuer' }));

    // Step 2, who buys and who travels. The customer of the file becomes its first traveller.
    const customerBox = await app.findByRole('combobox', { name: 'Client' });
    await app.user.type(customerBox, 'Tazi');
    await app.user.click(await app.findByRole('option', { name: /Rachid Tazi/ }));
    const priced = (await app.findByRole('heading', { name: 'Prix calculé par le serveur' })).closest('aside') as HTMLElement;
    expect(priced).not.toBeNull();
    // A double room is proposed first; the agent sells a bed in a room of four, and the server prices it again.
    expect((await within(priced).findAllByText('19 900,00 DH')).length).toBeGreaterThan(0);
    await choose(app, 'Chambre payée', 'Quadruple — 17 700,00 DH');
    expect((await within(priced).findAllByText('17 700,00 DH')).length).toBeGreaterThan(0);
    await app.settle();
    expect(within(priced).queryByText('19 900,00 DH')).toBeNull();
    const previews = exchanges('POST', '/api/bookings/price-preview');
    expect(previews.length).toBeGreaterThan(0);
    expect(previews.every((exchange) => exchange.status === 200 || exchange.aborted)).toBe(true);
    await app.user.click(app.getByRole('button', { name: 'Continuer' }));

    // Step 3, the summary, then the creation.
    await app.findByRole('heading', { name: 'Récapitulatif' });
    expect(page(app).getByText(`${departure.code} — Omra Ramadan`)).toBeTruthy();
    expect(page(app).getByText('Économique')).toBeTruthy();
    await app.user.click(app.getByRole('button', { name: 'Créer le devis' }));
    const created = await findToast(/^Devis .+ créé$/, { tone: 'ok' });

    expect(exchanges('POST', '/api/bookings').map((exchange) => exchange.status)).toEqual([200]);
    const rows = await agency.tenant((db) =>
      db.maybeOne(
        `SELECT b.id, b.ref, b.kind, b.status, b.departure_id, b.tier_id, b.customer_person_id, b.total_minor::int AS total_minor,
                (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id) AS travellers,
                (SELECT min(t.occupancy)::int FROM booking_traveller t WHERE t.booking_id = b.id AND t.person_id = b.customer_person_id) AS occupancy
           FROM booking b WHERE b.departure_id = $1`,
        [departure.id],
      ),
    );
    expect(rows).toMatchObject({ kind: 'umrah', status: 'quote', departure_id: departure.id, tier_id: economy.id, customer_person_id: customer.id, total_minor: 1770000, travellers: 1, occupancy: 4 });
    expect(created.text).toBe(`Devis ${String(rows?.ref)} créé`);
    await waitFor(() => expect(app.currentPath()).toBe(`/bookings/${String(rows?.id)}`));

    // The wizard lands on the file of the quote: its reference, what it is, whose it is, where it stands, who travels, what it is worth.
    await app.findByRole('heading', { level: 1, name: String(rows?.ref) });
    await app.settle();
    expect(app.queryByText('Page introuvable')).toBeNull();
    expect(page(app).getByText('Omra · Rachid Tazi')).toBeTruthy();
    expect(page(app).getAllByText('Devis').length).toBeGreaterThan(0);
    expect(app.getByRole('tab', { name: /^Voyageurs/ }).getAttribute('aria-selected')).toBe('true');
    expect(within(app.getByRole('tabpanel')).getAllByText('Rachid Tazi').length).toBeGreaterThan(0);
    expect(page(app).getAllByText('17 700,00 DH').length).toBeGreaterThan(0);

    // The page showed the answer of the creation. After a reload the same file is read again from the server.
    await app.reload();
    await shellFor(app, user);
    await app.findByRole('heading', { level: 1, name: String(rows?.ref) });
    expect(exchanges('GET', `/api/bookings/${String(rows?.id)}`).map((exchange) => exchange.status)).toContain(200);
    expect(page(app).getByText('Omra · Rachid Tazi')).toBeTruthy();
    expect(page(app).getAllByText('17 700,00 DH').length).toBeGreaterThan(0);
  });
});

describe('collect a cash payment', () => {
  it('opens the cash desk, takes cash on a confirmed file and hands out a numbered receipt', async () => {
    const { agency, user } = await signInAs('cashier');
    // A confirmed file of 17 700,00 DH is already on the server (selling it is the journey above; confirming it has no screen yet).
    const departure = await makeDeparture(agency, { title: 'Omra Chaabane' });
    const { booking } = await makeBooking(agency, departure, [{ first_name: 'Samira', last_name: 'Idrissi', cin: 'D301122', phone: '0663445566' }]);

    const app = await openApp('/');
    await shellFor(app, user);
    await openSection(app, 'Encaisser');
    await app.findByRole('heading', { level: 1, name: 'Encaisser un paiement' });

    // Find the file by the customer's name, then open it from its line.
    const findFile = async (): Promise<void> => {
      await app.user.type(await app.findByRole('searchbox', { name: 'Référence, nom du client, téléphone, CIN…' }), 'Idrissi');
      await app.user.click(await page(app).findByText(booking.ref));
      await app.findByRole('heading', { name: 'Paiement reçu' });
      expect(app.currentPath()).toBe(`/payments/new?booking_id=${booking.id}`);
      await app.settle();
    };
    await findFile();

    // Cash is proposed first, but the cashier's desk is still closed: the page says so and leads to the desk.
    expect((app.getByRole('radio', { name: 'Espèces' }) as HTMLInputElement).checked).toBe(true);
    expect(await app.findByText("Votre caisse n'est pas ouverte")).toBeTruthy();
    await app.user.click(app.getByRole('link', { name: 'Ouvrir ma caisse' }));
    await app.findByRole('heading', { level: 1, name: 'Caisse' });
    expect(app.currentPath()).toBe('/cash');
    await app.findByText('Ouvrir ma caisse');
    await app.settle();

    // The only desk of the branch is already chosen; the float is what is in the drawer this morning.
    expect((app.getByRole('combobox', { name: /^Caisse/ }) as HTMLSelectElement).value).toBe(agency.cashDeskId);
    await app.user.type(field(app, 'Fond de caisse'), '500');
    await app.user.click(app.getByRole('button', { name: 'Ouvrir la caisse' }));
    // The page says, with the name of the desk, that it is open and that money can be taken.
    const deskRow = await agency.tenant((db) => db.maybeOne('SELECT name FROM cash_desk WHERE id = $1', [agency.cashDeskId]));
    const opened = await findToast('est ouverte : vous pouvez encaisser.', { tone: 'ok' });
    expect(opened.text).toBe(`${String(deskRow?.name)} est ouverte : vous pouvez encaisser.`);
    // The page turns into the sheet of the open session, float in the drawer.
    expect((await page(app).findAllByText('500,00 DH')).length).toBeGreaterThan(0);
    expect(page(app).queryByRole('button', { name: 'Ouvrir la caisse' })).toBeNull();
    expect(exchanges('POST', '/api/cash-sessions/open').map((exchange) => exchange.status)).toEqual([200]);
    const session = await agency.tenant((db) => db.maybeOne("SELECT id, opening_float_minor::int AS float_minor, opened_by FROM cash_session WHERE cash_desk_id = $1 AND status = 'open'", [agency.cashDeskId]));
    expect(session).toMatchObject({ float_minor: 50000, opened_by: user.userId });

    // Back to the customer waiting at the counter.
    await openSection(app, 'Encaisser');
    await findFile();
    expect(field(app, 'Payeur').value).toBe('Samira Idrissi');
    const desk = within(app.getByRole('region', { name: 'Espèces et caisse' }));
    expect(await desk.findByText(/Session ouverte le/)).toBeTruthy();

    // No amount: refused in words, nothing sent.
    await app.user.click(app.getByRole('button', { name: 'Encaisser' }));
    expect(await app.findByText('Saisissez le montant reçu.')).toBeTruthy();
    expect(exchanges('POST', '/api/payments')).toEqual([]);

    // 5 000,00 DH in cash: the stamp duty on cash (0,25 %) is added to what the customer hands over.
    await app.user.type(field(app, 'Montant reçu'), '5000');
    const stampDuty = 1250;
    const toCollect = '5 012,50 DH';
    expect(await desk.findByText('12,50 DH')).toBeTruthy();
    expect(desk.getByText(toCollect)).toBeTruthy();
    await app.user.click(app.getByRole('button', { name: spaced(`Encaisser ${toCollect}`) }));

    const done = await app.findByText(/^Reçu .+ enregistré$/);
    expect(page(app).getByText('Paiement de Samira Idrissi encaissé.')).toBeTruthy();
    expect(page(app).getByText(`Reste à payer sur ${booking.ref} : 12 700,00 DH.`)).toBeTruthy();

    expect(exchanges('POST', '/api/payments').map((exchange) => exchange.status)).toEqual([200]);
    const receipt = await agency.tenant((db) =>
      db.maybeOne(
        `SELECT p.receipt_no, p.method, p.amount_minor::int AS amount_minor, p.stamp_duty_minor::int AS stamp_duty_minor, p.cash_session_id,
                (SELECT sum(a.amount_minor)::int FROM payment_allocation a WHERE a.payment_id = p.id AND a.booking_id = $1) AS on_file
           FROM payment p WHERE p.id IN (SELECT payment_id FROM payment_allocation WHERE booking_id = $1)`,
        [booking.id],
      ),
    );
    expect(receipt).toMatchObject({ method: 'cash', amount_minor: 500000, stamp_duty_minor: stampDuty, cash_session_id: session?.id, on_file: 500000 });
    expect(done.textContent).toBe(`Reçu ${String(receipt?.receipt_no)} enregistré`);
    // The receipt can be printed from here.
    expect(app.getByRole('link', { name: 'Imprimer le reçu' }).getAttribute('href')).toMatch(new RegExp(`^/print/receipts/${UUID}$`));

    // The drawer of the desk now holds the float and what the customer handed over, stamp duty included.
    await openSection(app, 'Caisse');
    await app.findByRole('heading', { level: 1, name: 'Caisse' });
    expect((await page(app).findAllByText('5 512,50 DH')).length).toBeGreaterThan(0);
  });
});
