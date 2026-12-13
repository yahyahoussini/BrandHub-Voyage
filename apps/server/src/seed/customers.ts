// Area 4 — the customer file: about forty persons with their families and passports, two organisations, six prospects.
// Birth dates are counted back from today so that everyone keeps the age their booking needs, whenever the seed runs.
import { type SeedContext, addDays, at, dh, nextCin, nextPassport, nextPhone } from './context';

/** ok: valid for years. soon: expires about five months from today, too early for every trip of the seed. none: no passport on record. */
type PassportState = 'ok' | 'soon' | 'none';

interface NewPerson {
  key: string;
  civility: 'M' | 'MME' | 'MLLE' | 'ENF';
  sex?: 'M' | 'F';
  first_name: string;
  last_name: string;
  first_name_ar?: string;
  last_name_ar?: string;
  /** Age in whole years today; `days` more days are added so nobody has a birthday between today and the trips. */
  age: number;
  days?: number;
  city: string;
  /** 'own' gets a new number, a key shares the number of that person (a child with a parent), undefined leaves it empty. */
  phone?: 'own' | string;
  passport?: PassportState;
  profession?: string;
  special_needs?: string;
  notes?: string;
  source?: string;
  consent?: boolean;
  branch?: 'casablanca' | 'rabat';
}

const PERSONS: NewPerson[] = [
  // Famille Alaoui — Omra, chambre quadruple.
  { key: 'alaoui_mohamed', civility: 'M', first_name: 'Mohamed', last_name: 'Alaoui', first_name_ar: 'محمد', last_name_ar: 'العلوي', age: 58, city: 'Casablanca', phone: 'own', profession: 'Commerçant', source: 'referral', consent: true },
  { key: 'alaoui_fatima', civility: 'MME', first_name: 'Fatima Zahra', last_name: 'Alaoui', first_name_ar: 'فاطمة الزهراء', last_name_ar: 'العلوي', age: 54, city: 'Casablanca', phone: 'own', profession: 'Enseignante' },
  { key: 'alaoui_yassine', civility: 'M', first_name: 'Yassine', last_name: 'Alaoui', first_name_ar: 'ياسين', last_name_ar: 'العلوي', age: 18, city: 'Casablanca', phone: 'own', profession: 'Étudiant' },
  { key: 'alaoui_salma', civility: 'ENF', sex: 'F', first_name: 'Salma', last_name: 'Alaoui', first_name_ar: 'سلمى', last_name_ar: 'العلوي', age: 10, city: 'Casablanca', phone: 'alaoui_fatima' },
  // Famille Benjelloun — Omra, deux adultes et trois enfants dont un bébé.
  { key: 'benjelloun_rachid', civility: 'M', first_name: 'Rachid', last_name: 'Benjelloun', first_name_ar: 'رشيد', last_name_ar: 'بنجلون', age: 47, city: 'Casablanca', phone: 'own', profession: 'Ingénieur', source: 'website', consent: true },
  { key: 'benjelloun_khadija', civility: 'MME', first_name: 'Khadija', last_name: 'Benjelloun', first_name_ar: 'خديجة', last_name_ar: 'بنجلون', age: 42, city: 'Casablanca', phone: 'own', passport: 'soon', profession: 'Pharmacienne' },
  { key: 'benjelloun_adam', civility: 'ENF', sex: 'M', first_name: 'Adam', last_name: 'Benjelloun', first_name_ar: 'آدم', last_name_ar: 'بنجلون', age: 9, city: 'Casablanca', phone: 'benjelloun_khadija' },
  { key: 'benjelloun_lina', civility: 'ENF', sex: 'F', first_name: 'Lina', last_name: 'Benjelloun', first_name_ar: 'لينا', last_name_ar: 'بنجلون', age: 5, city: 'Casablanca', phone: 'benjelloun_khadija' },
  { key: 'benjelloun_ilyas', civility: 'ENF', sex: 'M', first_name: 'Ilyas', last_name: 'Benjelloun', first_name_ar: 'إلياس', last_name_ar: 'بنجلون', age: 1, days: 30, city: 'Casablanca' },
  // Couple El Fassi — Omra confort, mobilité réduite.
  { key: 'elfassi_abdelkrim', civility: 'M', first_name: 'Abdelkrim', last_name: 'El Fassi', first_name_ar: 'عبد الكريم', last_name_ar: 'الفاسي', age: 71, city: 'Fès', phone: 'own', profession: 'Retraité', special_needs: 'Fauteuil roulant pour les longues distances, chambre proche de l’ascenseur' },
  { key: 'elfassi_zineb', civility: 'MME', first_name: 'Zineb', last_name: 'El Fassi', first_name_ar: 'زينب', last_name_ar: 'الفاسي', age: 67, city: 'Fès', phone: 'own', special_needs: 'Régime sans sel' },
  // Hajja Aïcha voyage avec son fils, qui est son mahram.
  { key: 'tahiri_aicha', civility: 'MME', first_name: 'Aïcha', last_name: 'Tahiri', first_name_ar: 'عائشة', last_name_ar: 'الطاهري', age: 74, city: 'Rabat', phone: 'own', branch: 'rabat' },
  { key: 'tahiri_omar', civility: 'M', first_name: 'Omar', last_name: 'Tahiri', first_name_ar: 'عمر', last_name_ar: 'الطاهري', age: 44, city: 'Rabat', phone: 'own', profession: 'Avocat', branch: 'rabat', consent: true },
  // Deux sœurs et deux amies — Omra, chambre quadruple de femmes.
  { key: 'chraibi_naima', civility: 'MME', first_name: 'Naïma', last_name: 'Chraïbi', first_name_ar: 'نعيمة', last_name_ar: 'الشرايبي', age: 56, city: 'Casablanca', phone: 'own', source: 'walk_in' },
  { key: 'chraibi_latifa', civility: 'MLLE', first_name: 'Latifa', last_name: 'Chraïbi', first_name_ar: 'لطيفة', last_name_ar: 'الشرايبي', age: 52, city: 'Casablanca', phone: 'own' },
  { key: 'bennis_houda', civility: 'MME', first_name: 'Houda', last_name: 'Bennis', first_name_ar: 'هدى', last_name_ar: 'بنيس', age: 49, city: 'Mohammedia', phone: 'own', passport: 'none', notes: 'Passeport en cours de renouvellement' },
  { key: 'lahlou_samira', civility: 'MME', first_name: 'Samira', last_name: 'Lahlou', first_name_ar: 'سميرة', last_name_ar: 'لحلو', age: 45, city: 'Casablanca', phone: 'own' },
  // Quatre hommes qui partagent une chambre.
  { key: 'ziani_abdelilah', civility: 'M', first_name: 'Abdelilah', last_name: 'Ziani', first_name_ar: 'عبد الإله', last_name_ar: 'الزياني', age: 61, city: 'Settat', phone: 'own', profession: 'Agriculteur' },
  { key: 'kettani_mustapha', civility: 'M', first_name: 'Mustapha', last_name: 'Kettani', first_name_ar: 'مصطفى', last_name_ar: 'الكتاني', age: 58, city: 'Settat', phone: 'own', passport: 'soon' },
  { key: 'sebti_hamid', civility: 'M', first_name: 'Hamid', last_name: 'Sebti', first_name_ar: 'حميد', last_name_ar: 'السبتي', age: 55, city: 'Berrechid', phone: 'own' },
  { key: 'naciri_brahim', civility: 'M', first_name: 'Brahim', last_name: 'Naciri', first_name_ar: 'إبراهيم', last_name_ar: 'الناصري', age: 63, city: 'Settat', phone: 'own', special_needs: 'Diabétique, réfrigérateur en chambre pour l’insuline' },
  // Voyageur seul en chambre individuelle : il annulera.
  { key: 'berrada_said', civility: 'M', first_name: 'Saïd', last_name: 'Berrada', first_name_ar: 'سعيد', last_name_ar: 'برادة', age: 47, city: 'Casablanca', phone: 'own', profession: 'Expert-comptable' },
  // Famille Amrani — Istanbul.
  { key: 'amrani_hicham', civility: 'M', first_name: 'Hicham', last_name: 'Amrani', first_name_ar: 'هشام', last_name_ar: 'العمراني', age: 41, city: 'Rabat', phone: 'own', profession: 'Médecin', branch: 'rabat', source: 'instagram', consent: true },
  { key: 'amrani_sanaa', civility: 'MME', first_name: 'Sanaa', last_name: 'Amrani', first_name_ar: 'سناء', last_name_ar: 'العمراني', age: 38, city: 'Rabat', phone: 'own', branch: 'rabat' },
  { key: 'amrani_rayan', civility: 'ENF', sex: 'M', first_name: 'Rayan', last_name: 'Amrani', first_name_ar: 'ريان', last_name_ar: 'العمراني', age: 9, city: 'Rabat', phone: 'amrani_sanaa', branch: 'rabat' },
  // Jeunes mariés — Istanbul.
  { key: 'filali_anas', civility: 'M', first_name: 'Anas', last_name: 'Filali', first_name_ar: 'أنس', last_name_ar: 'الفيلالي', age: 33, city: 'Casablanca', phone: 'own', source: 'instagram' },
  { key: 'filali_meryem', civility: 'MME', first_name: 'Meryem', last_name: 'Filali', first_name_ar: 'مريم', last_name_ar: 'الفيلالي', age: 30, city: 'Casablanca', phone: 'own' },
  // Salariés d'Atlas Textile — voyage de récompense à Istanbul.
  { key: 'idrissi_nabil', civility: 'M', first_name: 'Nabil', last_name: 'Idrissi', first_name_ar: 'نبيل', last_name_ar: 'الإدريسي', age: 45, city: 'Casablanca', phone: 'own', profession: 'Directeur commercial' },
  { key: 'cherkaoui_imane', civility: 'MME', first_name: 'Imane', last_name: 'Cherkaoui', first_name_ar: 'إيمان', last_name_ar: 'الشرقاوي', age: 36, city: 'Casablanca', phone: 'own', profession: 'Responsable export' },
  { key: 'squalli_tarik', civility: 'M', first_name: 'Tarik', last_name: 'Squalli', first_name_ar: 'طارق', last_name_ar: 'الصقلي', age: 39, city: 'Casablanca', phone: 'own', profession: 'Chef d’atelier' },
  { key: 'mernissi_loubna', civility: 'MLLE', first_name: 'Loubna', last_name: 'Mernissi', first_name_ar: 'لبنى', last_name_ar: 'المرنيسي', age: 29, city: 'Casablanca', phone: 'own', passport: 'soon', profession: 'Styliste' },
  // Couple Benkirane — séjour à la carte déjà effectué.
  { key: 'benkirane_othmane', civility: 'M', first_name: 'Othmane', last_name: 'Benkirane', first_name_ar: 'عثمان', last_name_ar: 'بنكيران', age: 52, city: 'Casablanca', phone: 'own', profession: 'Architecte', consent: true },
  { key: 'benkirane_ghita', civility: 'MME', first_name: 'Ghita', last_name: 'Benkirane', first_name_ar: 'غيثة', last_name_ar: 'بنكيران', age: 48, city: 'Casablanca', phone: 'own' },
  // Fiancés — devis de voyage de noces à la carte.
  { key: 'hajji_reda', civility: 'M', first_name: 'Réda', last_name: 'Hajji', first_name_ar: 'رضا', last_name_ar: 'الحاجي', age: 28, city: 'Casablanca', phone: 'own', source: 'facebook' },
  { key: 'ouali_kenza', civility: 'MLLE', first_name: 'Kenza', last_name: 'Ouali', first_name_ar: 'كنزة', last_name_ar: 'الوالي', age: 26, city: 'Casablanca', phone: 'own' },
  // Billet d'avion seul.
  { key: 'slaoui_mehdi', civility: 'M', first_name: 'Mehdi', last_name: 'Slaoui', first_name_ar: 'مهدي', last_name_ar: 'السلاوي', age: 35, city: 'Casablanca', phone: 'own', profession: 'Importateur' },
  // Couple Guessous — visa et hôtel Omra sans le forfait.
  { key: 'guessous_driss', civility: 'M', first_name: 'Driss', last_name: 'Guessous', first_name_ar: 'إدريس', last_name_ar: 'جسوس', age: 59, city: 'Rabat', phone: 'own', branch: 'rabat' },
  { key: 'guessous_malika', civility: 'MME', first_name: 'Malika', last_name: 'Guessous', first_name_ar: 'مليكة', last_name_ar: 'جسوس', age: 55, city: 'Rabat', phone: 'own', branch: 'rabat' },
  // Ancien client sans dossier en cours.
  { key: 'lamrani_younes', civility: 'M', first_name: 'Younes', last_name: 'Lamrani', first_name_ar: 'يونس', last_name_ar: 'العمراني', age: 50, city: 'Kénitra', phone: 'own', notes: 'A voyagé la saison dernière, à relancer pour le Ramadan', consent: true },
];

/** `[person, related, relation]` reads "related is the relation of person"; the server writes the other side itself. */
const RELATIONS: Array<[string, string, string]> = [
  ['alaoui_mohamed', 'alaoui_fatima', 'spouse'],
  ['alaoui_yassine', 'alaoui_mohamed', 'parent'],
  ['alaoui_yassine', 'alaoui_fatima', 'parent'],
  ['alaoui_salma', 'alaoui_mohamed', 'parent'],
  ['alaoui_salma', 'alaoui_fatima', 'parent'],
  ['alaoui_salma', 'alaoui_yassine', 'sibling'],
  ['benjelloun_rachid', 'benjelloun_khadija', 'spouse'],
  ['benjelloun_adam', 'benjelloun_rachid', 'parent'],
  ['benjelloun_adam', 'benjelloun_khadija', 'parent'],
  ['benjelloun_lina', 'benjelloun_rachid', 'parent'],
  ['benjelloun_lina', 'benjelloun_khadija', 'parent'],
  ['benjelloun_ilyas', 'benjelloun_rachid', 'parent'],
  ['benjelloun_ilyas', 'benjelloun_khadija', 'parent'],
  ['elfassi_abdelkrim', 'elfassi_zineb', 'spouse'],
  ['tahiri_omar', 'tahiri_aicha', 'parent'],
  ['tahiri_aicha', 'tahiri_omar', 'mahram'],
  ['chraibi_naima', 'chraibi_latifa', 'sibling'],
  ['amrani_hicham', 'amrani_sanaa', 'spouse'],
  ['amrani_rayan', 'amrani_hicham', 'parent'],
  ['amrani_rayan', 'amrani_sanaa', 'parent'],
  ['filali_anas', 'filali_meryem', 'spouse'],
  ['benkirane_othmane', 'benkirane_ghita', 'spouse'],
  ['guessous_driss', 'guessous_malika', 'spouse'],
];

function bornOn(today: string, age: number, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - age);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

async function seedPersons(ctx: SeedContext): Promise<void> {
  const { api, ids, today } = ctx;
  const phones = new Map<string, string>();
  for (const p of PERSONS) {
    let phone: string | undefined;
    if (p.phone === 'own') phone = nextPhone(ctx);
    else if (p.phone) phone = phones.get(p.phone);
    if (phone) phones.set(p.key, phone);
    const adult = p.age >= 18;
    const state: PassportState = p.passport ?? 'ok';
    // A passport lasts five years: one that expires in five months was issued four years and seven months ago.
    const expires = state === 'soon' ? addDays(today, 150) : addDays(today, 1400);
    const body: Record<string, unknown> = {
      civility: p.civility,
      sex: p.sex,
      first_name: p.first_name,
      last_name: p.last_name,
      first_name_ar: p.first_name_ar,
      last_name_ar: p.last_name_ar,
      // 200 days past the birthday: nobody changes age between today and the trips.
      birth_date: bornOn(today, p.age, p.days ?? 200),
      birth_place: p.city,
      city: p.city,
      cin: adult ? nextCin(ctx) : undefined,
      phone,
      whatsapp: p.phone === 'own' ? phone : undefined,
      email: adult && p.consent ? `${p.key.replace('_', '.')}@example.test` : undefined,
      profession: p.profession,
      special_needs: p.special_needs,
      notes: p.notes,
      source: p.source,
      marketing_consent: p.consent,
      branch_id: ids.get('branch', p.branch ?? 'casablanca'),
    };
    if (state !== 'none') {
      body.passport = {
        number: nextPassport(ctx),
        issuing_country: 'MAR',
        issued_on: addDays(expires, -1826),
        expires_on: expires,
        surname_latin: p.last_name.toUpperCase(),
        given_names_latin: p.first_name.toUpperCase(),
      };
    }
    const row = await api.post('/persons', body);
    ids.set('person', p.key, row.id);
  }

  for (const [person, related, relation] of RELATIONS) {
    const row = await api.post(`/persons/${ids.get('person', person)}/relations`, { related_person_id: ids.get('person', related), relation });
    ids.set('relation', `${person}>${related}:${relation}`, row.id);
  }

  // A few more papers than the passport: what an Umrah file asks for.
  await api.post(`/persons/${ids.get('person', 'alaoui_mohamed')}/documents`, { kind: 'family_book', number: 'LF-DEMO-0001', notes: 'Livret de famille présenté, copie à scanner' });
  await api.post(`/persons/${ids.get('person', 'elfassi_abdelkrim')}/documents`, { kind: 'vaccination', number: 'VAC-DEMO-0001', issued_on: addDays(today, -40), expires_on: addDays(today, 1055), notes: 'Méningite ACYW' });
  await api.post(`/persons/${ids.get('person', 'elfassi_zineb')}/documents`, { kind: 'vaccination', number: 'VAC-DEMO-0002', issued_on: addDays(today, -40), expires_on: addDays(today, 1055), notes: 'Méningite ACYW' });
}

async function seedOrganisations(ctx: SeedContext): Promise<void> {
  const { api, ids } = ctx;
  const company = await api.post('/organisations', {
    name: 'Atlas Textile SARL (démo)',
    kind: 'company',
    ice: '000000000000001',
    rc: 'DEMO-000001',
    if_no: '00000001',
    address: 'Zone industrielle de la Démonstration, lot 7',
    city: 'Casablanca',
    contact_name: 'Nabil Idrissi',
    phone: nextPhone(ctx),
    email: 'direction@atlas-textile.example.test',
    notes: 'Voyage de récompense annuel pour les meilleurs vendeurs',
  });
  ids.set('organisation', 'atlas_textile', company.id);
  const association = await api.post('/organisations', {
    name: 'Association Al Ihsane des retraités (démo)',
    kind: 'association',
    address: 'Maison des associations, bureau 3',
    city: 'Rabat',
    contact_name: 'Hajja Aïcha Tahiri',
    phone: nextPhone(ctx),
    email: 'bureau@al-ihsane.example.test',
    notes: 'Groupe d’une vingtaine de personnes chaque année pour la Omra de Chaâbane',
  });
  ids.set('organisation', 'al_ihsane', association.id);
}

/** Six prospects, one per stage of the pipeline. The one that is won is attached to its booking by the bookings section. */
async function seedLeads(ctx: SeedContext): Promise<void> {
  const { api, ids, today } = ctx;
  const sales = ctx.users.sales_agent?.id ?? ctx.ownerId;
  const soon = (days: number, time: string) => at(addDays(today, days), time, '+01:00');

  const fresh = await api.post('/leads', {
    full_name: 'Hassan Moutawakil', phone: nextPhone(ctx), interest_kind: 'umrah', interest_detail: 'Omra en couple, chambre double, plutôt la formule confort',
    departure_id: ids.get('departure', 'umrah'), pax_count: 2, budget_minor: dh(52000), source: 'facebook', assigned_to: sales, next_action_at: soon(1, '10:00'),
  });
  ids.set('lead', 'new', fresh.id);

  const contacted = await api.post('/leads', {
    full_name: 'Rajae Bensouda', phone: nextPhone(ctx), interest_kind: 'organised_tour', interest_detail: 'Istanbul entre amies, 3 personnes',
    departure_id: ids.get('departure', 'istanbul'), pax_count: 3, source: 'whatsapp', assigned_to: sales,
  });
  await api.post(`/leads/${contacted.id}/activities`, { kind: 'whatsapp', body: 'Programme et tarifs envoyés, elle consulte ses amies', next_action_at: soon(3, '16:00') });
  ids.set('lead', 'contacted', contacted.id);

  const quoted = await api.post('/leads', {
    full_name: 'Mounir Sqalli', phone: nextPhone(ctx), interest_kind: 'alacarte', interest_detail: 'Voyage de noces en Malaisie, 10 nuits, départ au printemps',
    pax_count: 2, budget_minor: dh(60000), source: 'referral', assigned_to: sales,
  });
  await api.post(`/leads/${quoted.id}/activities`, { kind: 'call', body: 'Souhaite Kuala Lumpur et Langkawi, vols avec une seule escale' });
  await api.post(`/leads/${quoted.id}/activities`, { kind: 'quote_sent', body: 'Devis à 57 800 DH envoyé par e-mail', next_action_at: soon(4, '11:00') });
  ids.set('lead', 'quoted', quoted.id);

  const toWin = await api.post('/leads', {
    person_id: ids.get('person', 'alaoui_mohamed'), interest_kind: 'umrah', interest_detail: 'Omra en famille, quatre personnes dans la même chambre',
    departure_id: ids.get('departure', 'umrah'), pax_count: 4, source: 'referral', assigned_to: sales,
  });
  await api.post(`/leads/${toWin.id}/activities`, { kind: 'visit', body: 'Passé à l’agence avec son épouse, choisit la formule économique' });
  ids.set('lead', 'won', toWin.id);

  const lost = await api.post('/leads', {
    full_name: 'Jamal Bakkali', phone: nextPhone(ctx), interest_kind: 'hajj', interest_detail: 'Hajj pour lui et sa mère', pax_count: 2, source: 'phone', assigned_to: sales,
  });
  await api.post(`/leads/${lost.id}/activities`, { kind: 'call', body: 'Explication du tirage au sort et des quotas' });
  await api.post(`/leads/${lost.id}/status`, { status: 'lost', lost_reason: 'Non retenu au tirage au sort du Hajj cette année' });
  ids.set('lead', 'lost', lost.id);

  // A walk-in who becomes a customer record before any booking: the lead is linked and ready for a file.
  const walkIn = await api.post('/leads', {
    full_name: 'Karima Bouzidi', phone: nextPhone(ctx), interest_kind: 'umrah_service', interest_detail: 'Visa Omra seul, elle a déjà ses billets', pax_count: 1, source: 'walk_in',
    assigned_to: sales, next_action_at: soon(2, '15:30'),
  });
  const converted = await api.post(`/leads/${walkIn.id}/convert`, { person: { civility: 'MME', first_name: 'Karima', last_name: 'Bouzidi', city: 'Salé', birth_date: bornOn(today, 42, 200) } });
  ids.set('lead', 'converted', walkIn.id);
  ids.set('person', 'bouzidi_karima', converted.person.id);
}

export async function seedCustomers(ctx: SeedContext): Promise<void> {
  await seedPersons(ctx);
  await seedOrganisations(ctx);
  await seedLeads(ctx);
  ctx.log(`Clients : ${ctx.ids.count('person')} personnes, ${ctx.ids.count('relation')} liens familiaux, ${ctx.ids.count('organisation')} organisations, ${ctx.ids.count('lead')} prospects.`);
}
