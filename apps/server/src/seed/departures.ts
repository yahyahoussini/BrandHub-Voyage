// Area 3 — the group trips: an open Umrah about ten weeks out, the next Umrah still a draft, an organised trip to Istanbul.
import { type SeedContext, addDays, at, dh } from './context';

type Cell = { tier_id: string; pax_type: string; occupancy: number; price_minor: number };

/** The cells of one tier: adults and children with a bed by room size (1 = single … 4 = quad), then the two prices without a bed. */
function tierCells(tierId: string, p: { adult: Record<number, number>; childWithBed: Record<number, number>; childNoBed: number; infant: number }): Cell[] {
  const cells: Cell[] = [];
  for (const [occupancy, price] of Object.entries(p.adult)) cells.push({ tier_id: tierId, pax_type: 'adult', occupancy: Number(occupancy), price_minor: dh(price) });
  for (const [occupancy, price] of Object.entries(p.childWithBed)) cells.push({ tier_id: tierId, pax_type: 'child_with_bed', occupancy: Number(occupancy), price_minor: dh(price) });
  cells.push({ tier_id: tierId, pax_type: 'child_no_bed', occupancy: 0, price_minor: dh(p.childNoBed) });
  cells.push({ tier_id: tierId, pax_type: 'infant', occupancy: 0, price_minor: dh(p.infant) });
  return cells;
}

async function seedUmrah(ctx: SeedContext): Promise<void> {
  const { api, ids, today } = ctx;
  const departs = addDays(today, 70);
  const toMakkah = addDays(departs, 4);
  const returns = addDays(departs, 14);

  const dep = await api.post('/departures', {
    kind: 'umrah',
    code: 'OMRA-DEMO-01',
    title: 'Omra 14 nuits — Madinah puis Makkah',
    title_ar: 'عمرة 14 ليلة — المدينة المنورة ثم مكة المكرمة',
    departs_on: departs,
    returns_on: returns,
    destination_country: 'SA',
    destination_label: 'Madinah et Makkah',
    season_label: 'Saison en cours',
    capacity: 45,
    min_pax: 20,
    deposit_percent: 40,
    balance_due_days_before: 21,
    // The first step is further out than the departure, so a file cancelled today already keeps a fee.
    cancellation_policy: [
      { days_before: 90, percent: 10 },
      { days_before: 45, percent: 25 },
      { days_before: 21, percent: 50 },
      { days_before: 7, percent: 100 },
    ],
    nusuk_contract_id: ids.get('contract', 'nusuk'),
    visa_deadline: addDays(departs, -25),
    documents_deadline: addDays(departs, -35),
    description: 'Vol direct Casablanca – Madinah, 4 nuits à Madinah puis 10 nuits à Makkah, retour de Djeddah. Encadrement religieux et accompagnateur marocain.',
    inclusions: 'Vols aller-retour, visa Omra, hébergement, petit-déjeuner, transferts et transport inter-villes en autocar climatisé, encadrement.',
    exclusions: 'Déjeuners et dîners, dépenses personnelles, assurance complémentaire, ziyarates optionnelles.',
    meeting_point: 'Aéroport Mohammed V, terminal 2, trois heures avant le départ',
  });
  ids.set('departure', 'umrah', dep.id);

  const eco = await api.post(`/departures/${dep.id}/tiers`, { code: 'ECO', name: 'Économique', description: 'Hôtel 3* à 900 m du Haram, navette gratuite' });
  const conf = await api.post(`/departures/${dep.id}/tiers`, { code: 'CONF', name: 'Confort', description: 'Hôtel 5* à 150 m du Haram' });
  ids.set('tier', 'umrah:ECO', eco.id);
  ids.set('tier', 'umrah:CONF', conf.id);

  // Madinah is the same hotel for everyone; in Makkah each tier has its own.
  const madinah = await api.post(`/departures/${dep.id}/stays`, { check_in: departs, check_out: toMakkah, hotel_id: ids.get('hotel', 'madinah'), meal_plan: 'BB' });
  const makkahEco = await api.post(`/departures/${dep.id}/stays`, { check_in: toMakkah, check_out: returns, hotel_id: ids.get('hotel', 'makkah_eco'), tier_id: eco.id, meal_plan: 'BB' });
  const makkahConf = await api.post(`/departures/${dep.id}/stays`, { check_in: toMakkah, check_out: returns, hotel_id: ids.get('hotel', 'makkah_confort'), tier_id: conf.id, meal_plan: 'HB' });
  ids.set('stay', 'umrah:madinah', madinah.id);
  ids.set('stay', 'umrah:makkah_eco', makkahEco.id);
  ids.set('stay', 'umrah:makkah_confort', makkahConf.id);

  const airline = ids.get('supplier', 'airline');
  await api.post(`/departures/${dep.id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'MED', airline_supplier_id: airline, flight_no: 'ZZ 201', departs_at: at(departs, '14:30', '+01:00'), arrives_at: at(departs, '22:05', '+03:00'), baggage: '2 x 23 kg', pnr: 'DEMO01', seats_blocked: 45 });
  await api.post(`/departures/${dep.id}/flights`, { direction: 'return', from_airport: 'JED', to_airport: 'CMN', airline_supplier_id: airline, flight_no: 'ZZ 202', departs_at: at(returns, '09:15', '+03:00'), arrives_at: at(returns, '13:40', '+01:00'), baggage: '2 x 23 kg + 5 L Zamzam', pnr: 'DEMO01', seats_blocked: 45 });

  await api.put(`/departures/${dep.id}/prices`, {
    cells: [
      ...tierCells(eco.id, { adult: { 4: 17900, 3: 18900, 2: 20900, 1: 26900 }, childWithBed: { 4: 15900, 3: 16900, 2: 18900 }, childNoBed: 11000, infant: 3500 }),
      ...tierCells(conf.id, { adult: { 4: 21400, 3: 22900, 2: 25400, 1: 33900 }, childWithBed: { 4: 19400, 3: 20900, 2: 23400 }, childNoBed: 12500, infant: 3500 }),
    ],
  });

  const ziyara = await api.post(`/departures/${dep.id}/extras`, { service_catalog_id: ids.get('service', 'ziyara_madinah'), per: 'person', is_optional: true });
  const insurance = await api.post(`/departures/${dep.id}/extras`, { service_catalog_id: ids.get('service', 'insurance'), per: 'person', is_optional: true });
  const wheelchair = await api.post(`/departures/${dep.id}/extras`, { name: 'Assistance fauteuil roulant (aéroports et Haram)', price_minor: dh(900), cost_minor: dh(650), per: 'person', is_optional: true });
  const transfer = await api.post(`/departures/${dep.id}/extras`, { service_catalog_id: ids.get('service', 'transfer_cmn'), name: 'Transfert privé domicile – aéroport', per: 'booking', is_optional: true });
  ids.set('extra', 'umrah:ziyara', ziyara.id);
  ids.set('extra', 'umrah:insurance', insurance.id);
  ids.set('extra', 'umrah:wheelchair', wheelchair.id);
  ids.set('extra', 'umrah:transfer', transfer.id);

  const release = addDays(departs, -21);
  const rooms = (stayId: string, costSar: Record<number, number>, counts: Record<number, number>) =>
    Object.entries(counts).map(([capacity, count]) => ({ stay_id: stayId, room_capacity: Number(capacity), rooms_count: count, release_date: release, cost_per_night_minor: (costSar[Number(capacity)] ?? 0) * 100, cost_currency: 'SAR' }));
  await api.put(`/departures/${dep.id}/inventory`, {
    items: [
      ...rooms(madinah.id, { 4: 420, 3: 380, 2: 340, 1: 320 }, { 4: 6, 3: 4, 2: 4, 1: 1 }),
      ...rooms(makkahEco.id, { 4: 360, 3: 330, 2: 300 }, { 4: 4, 3: 2, 2: 2 }),
      ...rooms(makkahConf.id, { 4: 980, 3: 900, 2: 820, 1: 780 }, { 4: 2, 3: 2, 2: 2, 1: 1 }),
    ],
  });

  await api.post(`/departures/${dep.id}/staff`, { role: 'group_leader', user_id: ctx.users.branch_manager?.id ?? ctx.ownerId, notes: 'Accompagne le groupe de Casablanca à Casablanca' });
  await api.post(`/departures/${dep.id}/staff`, { role: 'mourchid', full_name: 'Fqih Abdellah Demo', notes: 'Encadrement religieux, cours avant le départ' });
  await api.post(`/departures/${dep.id}/staff`, { role: 'guide', full_name: 'Abou Fahd (Dar Al Diyafa)', notes: 'Accueil à Madinah et transferts' });

  await api.post(`/departures/${dep.id}/status`, { to: 'open' });

  // The next Umrah is prepared from this one and stays a draft: same tiers, hotels, prices and rooms, eleven weeks later.
  const draft = await api.post(`/departures/${dep.id}/duplicate`, { code: 'OMRA-DEMO-02', departs_on: addDays(departs, 77), title: 'Omra 14 nuits — départ suivant (en préparation)' });
  ids.set('departure', 'umrah_draft', draft.id);
}

async function seedIstanbul(ctx: SeedContext): Promise<void> {
  const { api, ids, today } = ctx;
  const departs = addDays(today, 35);
  const returns = addDays(departs, 7);

  const dep = await api.post('/departures', {
    kind: 'organised_tour',
    code: 'IST-DEMO-01',
    title: 'Istanbul, 8 jours entre deux continents',
    title_ar: 'إسطنبول، 8 أيام بين قارتين',
    departs_on: departs,
    returns_on: returns,
    destination_country: 'TR',
    destination_label: 'Istanbul',
    capacity: 30,
    min_pax: 12,
    cancellation_policy: [
      { days_before: 60, percent: 15 },
      { days_before: 30, percent: 30 },
      { days_before: 14, percent: 60 },
      { days_before: 3, percent: 100 },
    ],
    documents_deadline: addDays(departs, -15),
    description: 'Sainte-Sophie, la Mosquée bleue, Topkapi, le Grand Bazar, une journée à Bursa et une croisière sur le Bosphore.',
    inclusions: 'Vols, 7 nuits en hôtel 4* avec petit-déjeuner, transferts, guide francophone et arabophone, visites du programme.',
    exclusions: 'Déjeuners et dîners, entrées non mentionnées, pourboires.',
    meeting_point: 'Aéroport Mohammed V, terminal 1, comptoir Atlas Démo Airlines',
  });
  ids.set('departure', 'istanbul', dep.id);

  const std = await api.post(`/departures/${dep.id}/tiers`, { code: 'STD', name: 'Standard' });
  ids.set('tier', 'istanbul:STD', std.id);

  const stay = await api.post(`/departures/${dep.id}/stays`, { check_in: departs, check_out: returns, hotel_id: ids.get('hotel', 'istanbul'), meal_plan: 'BB' });
  ids.set('stay', 'istanbul:hotel', stay.id);

  const airline = ids.get('supplier', 'airline');
  await api.post(`/departures/${dep.id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'IST', airline_supplier_id: airline, flight_no: 'ZZ 610', departs_at: at(departs, '08:20', '+01:00'), arrives_at: at(departs, '14:55', '+03:00'), baggage: '1 x 23 kg', pnr: 'DEMO02', seats_blocked: 30 });
  await api.post(`/departures/${dep.id}/flights`, { direction: 'return', from_airport: 'IST', to_airport: 'CMN', airline_supplier_id: airline, flight_no: 'ZZ 611', departs_at: at(returns, '16:10', '+03:00'), arrives_at: at(returns, '19:00', '+01:00'), baggage: '1 x 23 kg', pnr: 'DEMO02', seats_blocked: 30 });

  await api.put(`/departures/${dep.id}/prices`, {
    cells: tierCells(std.id, { adult: { 3: 9400, 2: 9900, 1: 12900 }, childWithBed: { 3: 7400, 2: 7900 }, childNoBed: 5500, infant: 1500 }),
  });

  const cruise = await api.post(`/departures/${dep.id}/extras`, { service_catalog_id: ids.get('service', 'bosphorus'), per: 'person', is_optional: true });
  const insurance = await api.post(`/departures/${dep.id}/extras`, { service_catalog_id: ids.get('service', 'insurance'), per: 'person', is_optional: true });
  ids.set('extra', 'istanbul:cruise', cruise.id);
  ids.set('extra', 'istanbul:insurance', insurance.id);

  await api.put(`/departures/${dep.id}/inventory`, {
    items: [
      { stay_id: stay.id, room_capacity: 2, rooms_count: 10, release_date: addDays(departs, -14), cost_per_night_minor: 7800, cost_currency: 'EUR' },
      { stay_id: stay.id, room_capacity: 3, rooms_count: 3, release_date: addDays(departs, -14), cost_per_night_minor: 9900, cost_currency: 'EUR' },
      { stay_id: stay.id, room_capacity: 1, rooms_count: 2, release_date: addDays(departs, -14), cost_per_night_minor: 6500, cost_currency: 'EUR' },
    ],
  });

  await api.post(`/departures/${dep.id}/staff`, { role: 'group_leader', user_id: ctx.users.sales_agent?.id ?? ctx.ownerId });
  await api.post(`/departures/${dep.id}/staff`, { role: 'guide', full_name: 'Elif Demo (Bosphore Réceptif)' });

  await api.post(`/departures/${dep.id}/status`, { to: 'open' });
}

export async function seedDepartures(ctx: SeedContext): Promise<void> {
  await seedUmrah(ctx);
  await seedIstanbul(ctx);
  ctx.log(`Départs : ${ctx.ids.count('departure')} (Omra ouverte à J+70, Omra suivante en brouillon, Istanbul à J+35).`);
}
