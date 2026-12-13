// Area 2 — what the agency buys and resells: suppliers, hotels, the price list of single services, the season contract.
import { type SeedContext, addDays, dh, nextPhone } from './context';

export async function seedCatalogue(ctx: SeedContext): Promise<void> {
  const { api, ids, today } = ctx;

  const suppliers: Array<{ key: string; body: Record<string, unknown> }> = [
    { key: 'airline', body: { kind: 'airline', name: 'Atlas Démo Airlines', country: 'MA', city: 'Casablanca', iata_code: 'ZZ', contact_name: 'Service groupes', email: 'groupes@atlas-demo-airlines.example.test', payment_terms: 'Acompte 25 % à la réservation du bloc, solde 30 jours avant le départ' } },
    { key: 'saudi', body: { kind: 'saudi_umrah_company', name: 'Dar Al Diyafa Umrah Services (démo)', legal_name: 'Dar Al Diyafa for Umrah Services Co.', country: 'SA', city: 'Makkah', contact_name: 'Abou Fahd', email: 'operations@dar-al-diyafa.example.test', licence_no: 'UMRAH-DEMO-000', default_currency: 'SAR', payment_terms: 'Virement avant émission des visas' } },
    { key: 'hotel_makkah_confort', body: { kind: 'hotel', name: 'Hôtel Al Safwa Démo', country: 'SA', city: 'Makkah', contact_name: 'Réservations groupes', email: 'groups@al-safwa-demo.example.test', default_currency: 'SAR' } },
    { key: 'hotel_makkah_eco', body: { kind: 'hotel', name: 'Hôtel Ajyad Al Khair Démo', country: 'SA', city: 'Makkah', contact_name: 'Réservations', email: 'reservations@ajyad-demo.example.test', default_currency: 'SAR' } },
    { key: 'hotel_madinah', body: { kind: 'hotel', name: 'Hôtel Taiba Al Nour Démo', country: 'SA', city: 'Madinah', contact_name: 'Réservations', email: 'reservations@taiba-demo.example.test', default_currency: 'SAR' } },
    { key: 'dmc_istanbul', body: { kind: 'dmc', name: 'Bosphore Réceptif (démo)', country: 'TR', city: 'Istanbul', contact_name: 'Elif Demo', email: 'ops@bosphore-receptif.example.test', default_currency: 'EUR', payment_terms: 'Solde 15 jours avant arrivée' } },
    { key: 'transport', body: { kind: 'transport', name: 'Transport Touristique Atlas (démo)', country: 'MA', city: 'Casablanca', contact_name: 'Driss Demo', email: 'exploitation@tta-demo.example.test', payment_terms: 'Fin de mois' } },
  ];
  for (const s of suppliers) {
    const row = await api.post('/suppliers', { ...s.body, phone: nextPhone(ctx) });
    ids.set('supplier', s.key, row.id);
  }

  const hotels: Array<{ key: string; body: Record<string, unknown> }> = [
    { key: 'makkah_confort', body: { name: 'Hôtel Al Safwa Démo', city: 'Makkah', country: 'SA', stars: 5, distance_m: 150, distance_label: '2 min à pied du Haram', address: 'Rue Ajyad (adresse fictive)', supplier_id: ids.get('supplier', 'hotel_makkah_confort') } },
    { key: 'makkah_eco', body: { name: 'Hôtel Ajyad Al Khair Démo', city: 'Makkah', country: 'SA', stars: 3, distance_m: 900, distance_label: '12 min à pied, navette gratuite', address: 'Quartier Misfalah (adresse fictive)', supplier_id: ids.get('supplier', 'hotel_makkah_eco') } },
    { key: 'madinah', body: { name: 'Hôtel Taiba Al Nour Démo', city: 'Madinah', country: 'SA', stars: 4, distance_m: 250, distance_label: '4 min à pied de la mosquée du Prophète', address: 'Zone centrale nord (adresse fictive)', supplier_id: ids.get('supplier', 'hotel_madinah') } },
    { key: 'istanbul', body: { name: 'Hôtel Sultanahmet Park Démo', city: 'Istanbul', country: 'TR', stars: 4, distance_label: 'Vieille ville, 5 min du tramway', address: 'Sultanahmet (adresse fictive)', supplier_id: ids.get('supplier', 'dmc_istanbul') } },
  ];
  for (const h of hotels) {
    const row = await api.post('/hotels', h.body);
    ids.set('hotel', h.key, row.id);
  }

  const services: Array<{ key: string; body: Record<string, unknown> }> = [
    { key: 'flight_ist', body: { kind: 'flight', code: 'VOL-CMN-IST', name: 'Billet Casablanca – Istanbul aller-retour', default_price_minor: dh(4200), default_cost_minor: dh(3750), supplier_id: ids.get('supplier', 'airline') } },
    { key: 'flight_jed', body: { kind: 'flight', code: 'VOL-CMN-JED', name: 'Billet Casablanca – Djeddah aller-retour', default_price_minor: dh(7600), default_cost_minor: dh(6950), supplier_id: ids.get('supplier', 'airline') } },
    { key: 'visa_umrah', body: { kind: 'visa', code: 'VISA-OMRA', name: 'Visa Omra (dossier et assurance saoudienne)', default_price_minor: dh(1600), default_cost_minor: dh(1250), supplier_id: ids.get('supplier', 'saudi') } },
    { key: 'hotel_makkah_night', body: { kind: 'hotel', code: 'NUIT-MAKKAH', name: 'Nuit à Makkah en chambre double (hors forfait)', default_price_minor: dh(1100), default_cost_minor: dh(900), supplier_id: ids.get('supplier', 'hotel_makkah_eco') } },
    { key: 'transfer_cmn', body: { kind: 'transfer', code: 'TRF-CMN', name: 'Transfert privé aéroport Mohammed V', default_price_minor: dh(400), default_cost_minor: dh(280), supplier_id: ids.get('supplier', 'transport') } },
    { key: 'ziyara_madinah', body: { kind: 'ziyara', code: 'ZIY-MED', name: 'Ziyara de Madinah (Quba, Uhud, les sept mosquées)', default_price_minor: dh(300), default_cost_minor: dh(180), supplier_id: ids.get('supplier', 'saudi') } },
    { key: 'insurance', body: { kind: 'insurance', code: 'ASSUR', name: 'Assurance assistance voyage', default_price_minor: dh(250), default_cost_minor: dh(140) } },
    { key: 'bosphorus', body: { kind: 'excursion', code: 'EXC-BOSPHORE', name: 'Croisière sur le Bosphore avec dîner', default_price_minor: dh(550), default_cost_minor: dh(380), supplier_id: ids.get('supplier', 'dmc_istanbul') } },
    { key: 'file_fee', body: { kind: 'fee', code: 'FRAIS-DOSSIER', name: 'Frais de dossier', default_price_minor: dh(200), vat_regime: 'standard', vat_rate_bp: 2000 } },
  ];
  for (const s of services) {
    const row = await api.post('/services', s.body);
    ids.set('service', s.key, row.id);
  }

  // The season contract with the Saudi company: without it no Umrah visa can be requested. It covers both Umrah departures.
  const contract = await api.post('/supplier-contracts', {
    supplier_id: ids.get('supplier', 'saudi'),
    kind: 'nusuk_agent',
    reference: 'NUSUK-DEMO-0001',
    season_label: 'Saison en cours',
    starts_on: addDays(today, -60),
    ends_on: addDays(today, 300),
    currency: 'SAR',
    total_minor: 18_000_000,
    deposit_minor: 4_500_000,
    status: 'active',
    terms: 'Contrat de démonstration : agent Nusuk pour la saison, visas, accueil aéroport et transport inter-villes.',
  });
  ids.set('contract', 'nusuk', contract.id);

  ctx.log(`Catalogue : ${ids.count('supplier')} fournisseurs, ${ids.count('hotel')} hôtels, ${ids.count('service')} prestations, ${ids.count('contract')} contrat.`);
}
