// Area 5 — the booking files: fifteen files across the five kinds of sale, brought to quote, option or confirmed.
// What happens to a file after it is sold (a traveller leaving, a cancellation with its fee, closing a trip that
// took place) is in aftersales.ts, because it needs the money to be in first.
import type { SeedClient } from './client';
import { type SeedContext, addDays, dh } from './context';

interface Pax {
  person: string;
  pax_type?: 'adult' | 'child_with_bed' | 'child_no_bed' | 'infant';
  /** People per room: 4 = quad … 1 = single; 0 for a child without a bed and an infant. */
  occupancy?: number;
  share_group?: string;
  is_lead?: boolean;
  /** The person recorded as mahram, who must travel on the same file. */
  mahram?: string;
  notes?: string;
}

function travellers(ctx: SeedContext, pax: Pax[]): Array<Record<string, unknown>> {
  return pax.map((t) => ({
    person_id: ctx.ids.get('person', t.person),
    pax_type: t.pax_type,
    occupancy: t.occupancy,
    share_group: t.share_group,
    is_lead: t.is_lead,
    mahram_person_id: t.mahram ? ctx.ids.get('person', t.mahram) : undefined,
    notes: t.notes,
  }));
}

/** The account of a standard role, or the owner's when the agency section did not create it. */
export function apiOf(ctx: SeedContext, role: string): SeedClient {
  return ctx.users[role]?.api ?? ctx.api;
}

/** Records a file under its key and returns it. Every answer of the bookings module is the whole file with its new version. */
function keep(ctx: SeedContext, key: string, file: any): any {
  if (!ctx.ids.has('booking', key)) ctx.ids.set('booking', key, file.id);
  return file;
}

async function seedUmrahFiles(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const owner = ctx.api;
  const sales = apiOf(ctx, 'sales_agent');
  const rabat = apiOf(ctx, 'branch_manager');
  const p = (key: string) => ids.get('person', key);
  const departure = ids.get('departure', 'umrah');
  const eco = ids.get('tier', 'umrah:ECO');
  const conf = ids.get('tier', 'umrah:CONF');
  const extra = (key: string) => ids.get('extra', `umrah:${key}`);

  // 1. Famille Alaoui: four in one room, the file that wins the prospect. Contract issued and signed.
  let file = await sales.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: eco, customer_person_id: p('alaoui_mohamed'), lead_id: ids.get('lead', 'won'), source: 'referral',
    notes: 'Souhaitent une chambre à un étage bas.',
    travellers: travellers(ctx, [
      { person: 'alaoui_mohamed', occupancy: 4, share_group: 'ALAOUI', is_lead: true },
      { person: 'alaoui_fatima', occupancy: 4, share_group: 'ALAOUI' },
      { person: 'alaoui_yassine', occupancy: 4, share_group: 'ALAOUI' },
      { person: 'alaoui_salma', pax_type: 'child_with_bed', occupancy: 4, share_group: 'ALAOUI' },
    ]),
    extras: [{ departure_extra_id: extra('ziyara') }],
  });
  file = keep(ctx, 'alaoui', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));
  await sales.patch(`/leads/${ids.get('lead', 'won')}`, { booking_id: file.id });
  const contract = await sales.post(`/bookings/${file.id}/documents`, { kind: 'contract', locale: 'fr' });
  await sales.post(`/bookings/${file.id}/documents/${contract.id}/sign`, { signed_by_name: 'Mohamed Alaoui' });
  ids.set('document', 'alaoui_contract', contract.id);

  // 2. Famille Benjelloun: two adults and a child share a triple, a small child without a bed, a baby.
  file = await sales.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: conf, customer_person_id: p('benjelloun_rachid'), source: 'website',
    travellers: travellers(ctx, [
      { person: 'benjelloun_rachid', occupancy: 3, share_group: 'BENJELLOUN', is_lead: true },
      { person: 'benjelloun_khadija', occupancy: 3, share_group: 'BENJELLOUN' },
      { person: 'benjelloun_adam', pax_type: 'child_with_bed', occupancy: 3, share_group: 'BENJELLOUN' },
      { person: 'benjelloun_lina', pax_type: 'child_no_bed', occupancy: 0, share_group: 'BENJELLOUN' },
      { person: 'benjelloun_ilyas', pax_type: 'infant', occupancy: 0, share_group: 'BENJELLOUN', notes: 'Lit bébé demandé dans les deux hôtels' },
    ]),
    extras: [{ departure_extra_id: extra('insurance') }, { departure_extra_id: extra('transfer') }],
  });
  keep(ctx, 'benjelloun', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 3. Couple El Fassi: double room in the comfort tier, wheelchair assistance for one of them.
  file = await sales.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: conf, customer_person_id: p('elfassi_abdelkrim'),
    internal_notes: 'Prévenir Dar Al Diyafa pour le fauteuil à l’arrivée à Madinah.',
    travellers: travellers(ctx, [
      { person: 'elfassi_abdelkrim', occupancy: 2, share_group: 'ELFASSI', is_lead: true },
      { person: 'elfassi_zineb', occupancy: 2, share_group: 'ELFASSI' },
    ]),
    extras: [{ departure_extra_id: extra('ziyara') }, { departure_extra_id: extra('wheelchair'), quantity: 1, person_id: p('elfassi_abdelkrim') }],
  });
  keep(ctx, 'elfassi', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 4. Hajja Aïcha and her son, her mahram: an option taken at the Rabat branch, seats held while they decide.
  file = await rabat.post('/bookings', {
    kind: 'umrah', status: 'option', departure_id: departure, tier_id: eco, customer_person_id: p('tahiri_omar'),
    travellers: travellers(ctx, [
      { person: 'tahiri_omar', occupancy: 2, share_group: 'TAHIRI', is_lead: true },
      { person: 'tahiri_aicha', occupancy: 2, share_group: 'TAHIRI', mahram: 'tahiri_omar' },
    ]),
  });
  keep(ctx, 'tahiri', file);

  // 5. Two sisters and two friends: a quote for a women's quad, one passport still missing.
  file = await owner.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: eco, customer_person_id: p('chraibi_naima'), source: 'walk_in',
    travellers: travellers(ctx, [
      { person: 'chraibi_naima', occupancy: 4, share_group: 'CHRAIBI', is_lead: true },
      { person: 'chraibi_latifa', occupancy: 4, share_group: 'CHRAIBI' },
      { person: 'bennis_houda', occupancy: 4, share_group: 'CHRAIBI' },
      { person: 'lahlou_samira', occupancy: 4, share_group: 'CHRAIBI' },
    ]),
    extras: [{ departure_extra_id: extra('ziyara') }],
  });
  keep(ctx, 'chraibi', file);
  const quote = await owner.post(`/bookings/${file.id}/documents`, { kind: 'quote', locale: 'ar' });
  ids.set('document', 'chraibi_quote', quote.id);

  // 6. Four men from Settat share a quad; the owner gives them a group discount.
  file = await owner.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: eco, customer_person_id: p('ziani_abdelilah'),
    discount: { amount_minor: dh(2000), reason: 'Remise groupe : quatre inscriptions le même jour' },
    travellers: travellers(ctx, [
      { person: 'ziani_abdelilah', occupancy: 4, share_group: 'SETTAT', is_lead: true },
      { person: 'kettani_mustapha', occupancy: 4, share_group: 'SETTAT' },
      { person: 'sebti_hamid', occupancy: 4, share_group: 'SETTAT' },
      { person: 'naciri_brahim', occupancy: 4, share_group: 'SETTAT' },
    ]),
  });
  keep(ctx, 'settat', await owner.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 7. A traveller alone in a single room. He pays a deposit, then cancels: see aftersales.ts.
  file = await sales.post('/bookings', {
    kind: 'umrah', departure_id: departure, tier_id: conf, customer_person_id: p('berrada_said'),
    travellers: travellers(ctx, [{ person: 'berrada_said', occupancy: 1, is_lead: true }]),
    extras: [{ departure_extra_id: extra('insurance') }],
  });
  keep(ctx, 'berrada', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));
}

async function seedIstanbulFiles(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const sales = apiOf(ctx, 'sales_agent');
  const rabat = apiOf(ctx, 'branch_manager');
  const p = (key: string) => ids.get('person', key);
  const departure = ids.get('departure', 'istanbul');
  const std = ids.get('tier', 'istanbul:STD');
  const extra = (key: string) => ids.get('extra', `istanbul:${key}`);

  // 8. Famille Amrani, sold in Rabat: a triple with their son.
  let file = await rabat.post('/bookings', {
    kind: 'organised_tour', departure_id: departure, tier_id: std, customer_person_id: p('amrani_hicham'), source: 'instagram',
    travellers: travellers(ctx, [
      { person: 'amrani_hicham', occupancy: 3, share_group: 'AMRANI', is_lead: true },
      { person: 'amrani_sanaa', occupancy: 3, share_group: 'AMRANI' },
      { person: 'amrani_rayan', pax_type: 'child_with_bed', occupancy: 3, share_group: 'AMRANI' },
    ]),
    extras: [{ departure_extra_id: extra('cruise') }],
  });
  keep(ctx, 'amrani', await rabat.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 9. Newly-weds: a quote that becomes an option when they ask to hold the seats.
  file = await sales.post('/bookings', {
    kind: 'organised_tour', departure_id: departure, tier_id: std, customer_person_id: p('filali_anas'), source: 'instagram',
    notes: 'Voyage de noces : chambre avec lit double.',
    travellers: travellers(ctx, [
      { person: 'filali_anas', occupancy: 2, share_group: 'FILALI', is_lead: true },
      { person: 'filali_meryem', occupancy: 2, share_group: 'FILALI' },
    ]),
    extras: [{ departure_extra_id: extra('cruise') }, { departure_extra_id: extra('insurance') }],
  });
  keep(ctx, 'filali', await sales.post(`/bookings/${file.id}/option`, { version: file.version }));

  // 10. Atlas Textile rewards four employees: the company is the customer and will be invoiced.
  file = await sales.post('/bookings', {
    kind: 'organised_tour', departure_id: departure, tier_id: std, organisation_id: ids.get('organisation', 'atlas_textile'), customer_person_id: p('idrissi_nabil'),
    internal_notes: 'Facture au nom de la société, règlement par virement.',
    travellers: travellers(ctx, [
      { person: 'idrissi_nabil', occupancy: 2, share_group: 'ATLAS-H', is_lead: true },
      { person: 'squalli_tarik', occupancy: 2, share_group: 'ATLAS-H' },
      { person: 'cherkaoui_imane', occupancy: 2, share_group: 'ATLAS-F' },
      { person: 'mernissi_loubna', occupancy: 2, share_group: 'ATLAS-F' },
    ]),
    extras: [{ departure_extra_id: extra('cruise') }, { departure_extra_id: extra('insurance') }],
  });
  keep(ctx, 'atlas_textile', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));
}

/** Files without a departure: free lines, each with its sale price and its cost. */
async function seedFreeFiles(ctx: SeedContext): Promise<void> {
  const { ids, today } = ctx;
  const sales = apiOf(ctx, 'sales_agent');
  const rabat = apiOf(ctx, 'branch_manager');
  const p = (key: string) => ids.get('person', key);
  const supplier = (key: string) => ids.get('supplier', key);
  const service = (key: string) => ids.get('service', key);

  // 11. À la carte, already travelled: a week in Dubai three weeks ago. Paid in money.ts, closed in aftersales.ts.
  const dubaiOut = addDays(today, -24);
  const dubaiBack = addDays(today, -17);
  let file = await sales.post('/bookings', {
    kind: 'alacarte', customer_person_id: p('benkirane_othmane'), travel_start: dubaiOut, travel_end: dubaiBack, destination_label: 'Dubaï',
    travellers: travellers(ctx, [{ person: 'benkirane_othmane', is_lead: true }, { person: 'benkirane_ghita' }]),
    lines: [
      { kind: 'flight', label: 'Vols Casablanca – Dubaï aller-retour', quantity: 2, unit_price_minor: dh(5400), cost_minor: dh(9700), supplier_id: supplier('airline'), starts_on: dubaiOut, ends_on: dubaiBack, supplier_ref: 'DEMO-DXB-01' },
      { kind: 'hotel', label: 'Hôtel 4* Dubaï Marina, 7 nuits en chambre double avec petit-déjeuner', quantity: 7, unit_price_minor: dh(1450), cost_minor: 320_000, cost_currency: 'AED', fx_rate: 2.72, starts_on: dubaiOut, ends_on: dubaiBack, supplier_ref: 'DEMO-HTL-77' },
      { kind: 'visa', label: 'Visa Émirats 30 jours', quantity: 2, unit_price_minor: dh(950), cost_minor: dh(1400) },
      { kind: 'transfer', service_catalog_id: service('transfer_cmn'), quantity: 2, starts_on: dubaiOut },
      { kind: 'excursion', label: 'Safari dans le désert avec dîner', quantity: 2, unit_price_minor: dh(650), cost_minor: 30_000, cost_currency: 'AED', fx_rate: 2.72, starts_on: addDays(dubaiOut, 3) },
    ],
  });
  keep(ctx, 'benkirane', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 12. À la carte, still a quote: a honeymoon in Malaysia, with costs in foreign currency and a discount.
  const noces = addDays(today, 120);
  file = await sales.post('/bookings', {
    kind: 'alacarte', customer_person_id: p('hajji_reda'), travel_start: noces, travel_end: addDays(noces, 10), destination_label: 'Kuala Lumpur et Langkawi', source: 'facebook',
    travellers: travellers(ctx, [{ person: 'hajji_reda', is_lead: true }, { person: 'ouali_kenza' }]),
    lines: [
      { kind: 'flight', label: 'Vols Casablanca – Kuala Lumpur aller-retour, une escale', quantity: 2, unit_price_minor: dh(11800), cost_minor: dh(21600), starts_on: noces, ends_on: addDays(noces, 10) },
      { kind: 'hotel', label: 'Hôtel 5* Kuala Lumpur centre, 4 nuits', quantity: 4, unit_price_minor: dh(1650), cost_minor: 240_000, cost_currency: 'MYR', fx_rate: 2.25, starts_on: noces, ends_on: addDays(noces, 4) },
      { kind: 'flight', label: 'Vols intérieurs Kuala Lumpur – Langkawi aller-retour', quantity: 2, unit_price_minor: dh(1300), cost_minor: 90_000, cost_currency: 'MYR', fx_rate: 2.25, starts_on: addDays(noces, 4), ends_on: addDays(noces, 10) },
      { kind: 'hotel', label: 'Resort 5* Langkawi, 6 nuits en villa bord de mer', quantity: 6, unit_price_minor: dh(2900), cost_minor: 660_000, cost_currency: 'MYR', fx_rate: 2.25, starts_on: addDays(noces, 4), ends_on: addDays(noces, 10) },
      { kind: 'insurance', service_catalog_id: service('insurance'), quantity: 2 },
    ],
  });
  // A sales agent may not give a discount: the owner grants it on the quote before it is printed.
  file = keep(ctx, 'hajji', await ctx.api.post(`/bookings/${file.id}/discount`, { amount_minor: dh(1000), reason: 'Geste commercial voyage de noces', version: file.version }));
  const quote = await sales.post(`/bookings/${file.id}/documents`, { kind: 'quote', locale: 'fr' });
  ids.set('document', 'hajji_quote', quote.id);

  // 13. Single service: a flight only, ticket issued.
  const flightOut = addDays(today, 12);
  file = await sales.post('/bookings', {
    kind: 'single_service', customer_person_id: p('slaoui_mehdi'), travel_start: flightOut, travel_end: addDays(flightOut, 6), destination_label: 'Istanbul',
    travellers: travellers(ctx, [{ person: 'slaoui_mehdi', is_lead: true }]),
    lines: [{ kind: 'flight', service_catalog_id: service('flight_ist'), quantity: 1, person_id: p('slaoui_mehdi'), starts_on: flightOut, ends_on: addDays(flightOut, 6) }],
  });
  file = keep(ctx, 'slaoui', await sales.post(`/bookings/${file.id}/confirm`, { version: file.version }));
  const flightLine = file.lines.find((l: any) => l.kind === 'flight');
  const ticketed = await sales.post(`/bookings/${file.id}/tickets`, {
    booking_line_id: flightLine.id, ticket_no: '999-0000000001', airline: 'Atlas Démo Airlines', pnr: 'DEMO77', fare_minor: dh(3100), taxes_minor: dh(650), version: file.version,
  });
  ids.set('ticket', 'slaoui', ticketed.ticket_id);

  // 14. Umrah services without the package, sold in Rabat: visas, six nights in Makkah, the ziyara.
  const umrahAlone = addDays(today, 45);
  file = await rabat.post('/bookings', {
    kind: 'umrah_service', customer_person_id: p('guessous_driss'), travel_start: umrahAlone, travel_end: addDays(umrahAlone, 9), destination_label: 'Makkah',
    notes: 'Voyagent avec leurs propres billets, arrivée à Djeddah.',
    travellers: travellers(ctx, [{ person: 'guessous_driss', is_lead: true }, { person: 'guessous_malika' }]),
    lines: [
      { kind: 'visa', service_catalog_id: service('visa_umrah'), quantity: 2 },
      { kind: 'hotel', service_catalog_id: service('hotel_makkah_night'), quantity: 6, starts_on: addDays(umrahAlone, 1), ends_on: addDays(umrahAlone, 7) },
      { kind: 'ziyara', service_catalog_id: service('ziyara_madinah'), quantity: 2 },
      { kind: 'transfer', label: 'Transferts Djeddah – Makkah – Djeddah en voiture privée', quantity: 1, unit_price_minor: dh(1400), cost_minor: 42_000, cost_currency: 'SAR', fx_rate: 2.68, supplier_id: supplier('saudi') },
    ],
  });
  keep(ctx, 'guessous', await rabat.post(`/bookings/${file.id}/confirm`, { version: file.version }));

  // 15. A visa-only quote for the walk-in prospect, which she gives up: cancelled while still a quote, so no fee.
  file = await sales.post('/bookings', {
    kind: 'umrah_service', customer_person_id: p('bouzidi_karima'), lead_id: ids.get('lead', 'converted'), travel_start: addDays(today, 30), travel_end: addDays(today, 40), destination_label: 'Makkah',
    travellers: travellers(ctx, [{ person: 'bouzidi_karima', is_lead: true }]),
    lines: [{ kind: 'visa', service_catalog_id: service('visa_umrah'), quantity: 1 }],
  });
  keep(ctx, 'bouzidi', await ctx.api.post(`/bookings/${file.id}/cancel`, { reason: 'La cliente a obtenu son visa par un proche', version: file.version }));
}

export async function seedBookings(ctx: SeedContext): Promise<void> {
  await seedUmrahFiles(ctx);
  await seedIstanbulFiles(ctx);
  await seedFreeFiles(ctx);
  ctx.log(`Dossiers : ${ctx.ids.count('booking')} (forfait Omra, voyage organisé, à la carte, service seul, prestation Omra), ${ctx.ids.count('document')} documents émis, ${ctx.ids.count('ticket')} billet.`);
}
