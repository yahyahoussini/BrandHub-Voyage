import { randomInt, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { normalizePhone } from '../src/modules/crm/common';
import { type Client, type TestAgency, makeAgency, makeBooking, makeClient, makeDeparture, makePerson, uniq } from './helpers';

async function journal(a: TestAgency, action: string, entityId?: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 AND ($2::uuid IS NULL OR entity_id = $2) ORDER BY id', [action, entityId ?? null]));
}

/** A Moroccan mobile number nobody else in the test file has, in the national form people type. */
function mobile(): string {
  return `06${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
}

const international = (national: string) => `+212${national.slice(1)}`;
const cinNo = () => uniq('K').toUpperCase();

/** A person created through the API; fails loudly when the API refuses. */
async function createPerson(api: Client, over: Record<string, unknown> = {}): Promise<any> {
  const res = await api.post('/persons', { first_name: 'Ahmed', last_name: uniq('Tazi'), ...over });
  if (res.status !== 200) throw new Error(`person not created: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

describe('crm: how a phone number is written', () => {
  it('gives one form to the ways a Moroccan number is typed', () => {
    expect(normalizePhone('0661 12 34 56')).toBe('+212661123456');
    expect(normalizePhone('06.61.12.34.56')).toBe('+212661123456');
    expect(normalizePhone('07-61-12-34-56')).toBe('+212761123456');
    expect(normalizePhone('00212661123456')).toBe('+212661123456');
    expect(normalizePhone('212661123456')).toBe('+212661123456');
    expect(normalizePhone('+212 661 123 456')).toBe('+212661123456');
    expect(normalizePhone('+212 (0) 661-123456')).toBe('+212661123456');
    expect(normalizePhone('0522 30 40 50')).toBe('+212522304050');
  });

  it('keeps foreign and short numbers, and refuses what is not a number', () => {
    expect(normalizePhone('0033 6 12 34 56 78')).toBe('+33612345678');
    expect(normalizePhone('+966 50 123 4567')).toBe('+966501234567');
    expect(normalizePhone('12345678')).toBe('12345678');
    expect(normalizePhone('appeler le soir')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
    expect(normalizePhone('+1234567890123456')).toBeNull();
  });
});

describe('crm: persons', () => {
  let a: TestAgency;
  beforeAll(async () => {
    a = await makeAgency();
  });

  it('records a person, normalises what was typed and writes the journal', async () => {
    const phone = mobile();
    const cin = cinNo();
    const res = await a.api.post('/persons', {
      civility: 'MME',
      first_name: '  Fatima Zahra ',
      last_name: 'Bénali',
      birth_date: '1985-03-04',
      nationality: 'mar',
      cin: `${cin.slice(0, 2).toLowerCase()} ${cin.slice(2, 6)}-${cin.slice(6)}`,
      phone: `${phone.slice(0, 4)} ${phone.slice(4, 6)} ${phone.slice(6, 8)} ${phone.slice(8)}`,
      whatsapp: `00212${phone.slice(1)}`,
      email: 'Fatima.Benali@Example.test',
      city: 'Fès',
      notes: '',
      marketing_consent: true,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      civility: 'MME',
      sex: 'F',
      first_name: 'Fatima Zahra',
      last_name: 'Bénali',
      birth_date: '1985-03-04',
      nationality: 'MAR',
      cin,
      phone: international(phone),
      whatsapp: international(phone),
      email: 'fatima.benali@example.test',
      notes: null,
      marketing_consent: true,
      branch_id: a.branchId,
      created_by: a.ownerId,
      is_archived: false,
      documents: [],
      relations: [],
      counts: { bookings_as_customer: 0, bookings_as_traveller: 0, payments: 0, leads: 0, attachments: 0 },
    });
    expect(res.body.consent_at).not.toBeNull();

    const lines = await journal(a, 'person.created', res.body.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].user_id).toBe(a.ownerId);

    const read = await a.api.get(`/persons/${res.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body.id).toBe(res.body.id);
  });

  it('records a person together with the passport in hand', async () => {
    const number = uniq('P').toUpperCase();
    const person = await createPerson(a.api, { passport: { number, expires_on: '2032-04-30', issuing_country: 'mar' } });
    expect(person.documents).toHaveLength(1);
    expect(person.documents[0]).toMatchObject({ kind: 'passport', number, expires_on: '2032-04-30', issuing_country: 'MAR', is_primary: true });
    expect(await journal(a, 'person.document_added', person.documents[0].id)).toHaveLength(1);

    // An incomplete passport refuses the whole creation: no person is left behind.
    const lastName = uniq('Sansdate');
    const refused = await a.api.post('/persons', { first_name: 'Omar', last_name: lastName, passport: { number: uniq('P') } });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('passport_incomplete');
    expect((await a.api.get(`/persons?q=${lastName}`)).body.total).toBe(0);
  });

  it('refuses invalid input', async () => {
    const bad: Record<string, unknown>[] = [
      { first_name: 'Ahmed' },
      { first_name: '', last_name: 'Alami' },
      { first_name: 'Ahmed', last_name: 'Alami', nickname: 'Hmida' },
      { first_name: 'Ahmed', last_name: 'Alami', phone: 'appeler le soir' },
      { first_name: 'Ahmed', last_name: 'Alami', email: 'pas-une-adresse' },
      { first_name: 'Ahmed', last_name: 'Alami', birth_date: '2990-01-01' },
      { first_name: 'Ahmed', last_name: 'Alami', birth_date: '1987-02-30' },
      { first_name: 'Ahmed', last_name: 'Alami', nationality: 'Maroc' },
      { first_name: 'Ahmed', last_name: 'Alami', cin: 'A!' },
      { first_name: 'Ahmed', last_name: 'Alami', civility: 'DR' },
      { first_name: 'Ahmed', last_name: 'Alami', branch_id: 'siege' },
    ];
    for (const body of bad) {
      const res = await a.api.post('/persons', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }
  });

  it('refuses a civility that contradicts the sex, and a branch that does not exist', async () => {
    const mismatch = await a.api.post('/persons', { civility: 'M', sex: 'F', first_name: 'Ahmed', last_name: uniq('Alami') });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe('civility_sex_mismatch');

    const nowhere = await a.api.post('/persons', { first_name: 'Ahmed', last_name: uniq('Alami'), branch_id: randomUUID() });
    expect(nowhere.status).toBe(404);

    // A child's civility says nothing of the sex.
    const child = await createPerson(a.api, { civility: 'ENF', sex: 'F', first_name: 'Lina' });
    expect(child.sex).toBe('F');
  });

  describe('duplicates', () => {
    it('stops a second person with the same CIN, whatever the caller says', async () => {
      const cin = cinNo();
      const first = await createPerson(a.api, { first_name: 'Rachid', cin });

      const again = await a.api.post('/persons', { first_name: 'Rashid', last_name: uniq('Autre'), cin: `${cin.slice(0, 3).toLowerCase()} ${cin.slice(3)}` });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('possible_duplicate');
      expect(again.body.error.details.candidates).toHaveLength(1);
      expect(again.body.error.details.candidates[0]).toMatchObject({ id: first.id, first_name: 'Rachid', cin, reasons: ['cin'] });

      // Two people cannot hold one CIN: forcing does not help.
      const forced = await a.api.post('/persons', { first_name: 'Rashid', last_name: uniq('Autre'), cin, force: true });
      expect(forced.status).toBe(409);
      expect(forced.body.error.code).toBe('duplicate');
      expect(forced.body.error.details.field).toBe('cin');
    });

    it('stops a second person with the same passport number unless forced', async () => {
      const number = uniq('PP').toUpperCase();
      const first = await createPerson(a.api, { first_name: 'Samira', passport: { number, expires_on: '2031-01-01' } });

      const body = { first_name: 'Samia', last_name: uniq('Autre'), passport: { number: `${number.slice(0, 2).toLowerCase()} ${number.slice(2)}`, expires_on: '2031-01-01' } };
      const again = await a.api.post('/persons', body);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('possible_duplicate');
      expect(again.body.error.details.candidates.map((c: any) => [c.id, c.reasons])).toEqual([[first.id, ['passport']]]);

      const forced = await a.api.post('/persons', { ...body, force: true });
      expect(forced.status).toBe(200);
      const lines = await journal(a, 'person.created', forced.body.id);
      expect(lines[0].detail.created_despite).toEqual([first.id]);
    });

    it('stops the same name and birth date, whatever the order, the case and the accents', async () => {
      const family = uniq('Elidrissi');
      const first = await createPerson(a.api, { first_name: 'Saïd', last_name: `Aït ${family}`, birth_date: '1990-01-02' });

      const again = await a.api.post('/persons', { first_name: `AIT ${family.toUpperCase()}`, last_name: 'said', birth_date: '1990-01-02' });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('possible_duplicate');
      expect(again.body.error.details.candidates.map((c: any) => [c.id, c.reasons])).toEqual([[first.id, ['name_birth_date']]]);

      // The same name born another day is someone else.
      const cousin = await a.api.post('/persons', { first_name: 'Saïd', last_name: `Aït ${family}`, birth_date: '1991-01-02' });
      expect(cousin.status).toBe(200);
    });

    it('stops the same phone and first name, but lets a family share a phone', async () => {
      const phone = mobile();
      const first = await createPerson(a.api, { first_name: 'Khadija', phone });

      const again = await a.api.post('/persons', { first_name: 'khadija', last_name: uniq('Autre'), phone: international(phone) });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('possible_duplicate');
      expect(again.body.error.details.candidates.map((c: any) => [c.id, c.reasons])).toEqual([[first.id, ['phone_first_name']]]);

      const daughter = await a.api.post('/persons', { first_name: 'Imane', last_name: first.last_name, phone });
      expect(daughter.status).toBe(200);
    });

    it('finds a person written to the database without normalisation, and archived people too', async () => {
      const phone = mobile();
      const old = await makePerson(a, { first_name: 'Mustapha', phone, is_archived: true });
      const again = await a.api.post('/persons', { first_name: 'Mustapha', last_name: uniq('Autre'), phone: international(phone) });
      expect(again.status).toBe(409);
      expect(again.body.error.details.candidates[0]).toMatchObject({ id: old.id, is_archived: true });
    });

    it('answers the same check without creating anyone', async () => {
      const cin = cinNo();
      const phone = mobile();
      const person = await createPerson(a.api, { first_name: 'Nadia', cin, phone, birth_date: '1979-11-23' });
      const before = (await a.api.get('/persons?limit=1')).body.total;

      const both = await a.api.get(`/persons/duplicates?cin=${cin.toLowerCase()}&first_name=Nadia&phone=${phone}`);
      expect(both.status).toBe(200);
      expect(both.body.total).toBe(1);
      expect(both.body.candidates[0].id).toBe(person.id);
      expect(both.body.candidates[0].reasons.sort()).toEqual(['cin', 'phone_first_name']);

      const byName = await a.api.get(`/persons/duplicates?first_name=${person.last_name}&last_name=NADIA&birth_date=1979-11-23`);
      expect(byName.body.candidates.map((c: any) => c.reasons)).toEqual([['name_birth_date']]);

      // Editing an existing record: it is not its own duplicate.
      expect((await a.api.get(`/persons/duplicates?cin=${cin}&exclude_id=${person.id}`)).body).toEqual({ candidates: [], total: 0 });
      expect((await a.api.get('/persons/duplicates')).body).toEqual({ candidates: [], total: 0 });
      expect((await a.api.get('/persons/duplicates?birth_date=1979-13-45')).status).toBe(400);
      expect((await a.api.get('/persons?limit=1')).body.total).toBe(before);
    });
  });

  describe('search', () => {
    let person: any;
    let phone: string;
    let cin: string;
    let passportNo: string;
    let family: string;

    beforeAll(async () => {
      phone = mobile();
      cin = cinNo();
      passportNo = uniq('ZX').toUpperCase();
      family = uniq('Ouarab');
      person = await createPerson(a.api, {
        first_name: 'Saïd',
        last_name: `Aït-${family}`,
        cin,
        phone,
        city: 'Agadir',
        sex: 'M',
        passport: { number: passportNo, expires_on: '2033-05-05' },
      });
    });

    const found = async (q: string): Promise<string[]> => {
      const res = await a.api.get(`/persons?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(res.body.items.length);
      return res.body.items.map((p: any) => p.id);
    };

    it('finds by name, in any order, with or without accents', async () => {
      expect(await found(family)).toEqual([person.id]);
      expect(await found(`${family} said`)).toEqual([person.id]);
      expect(await found(`AIT ${family.toUpperCase()}`)).toEqual([person.id]);
      expect(await found(`saïd aït ${family}`)).toEqual([person.id]);
      expect(await found(`${family} youssef`)).toEqual([]);
    });

    it('finds by phone in whichever form it is typed', async () => {
      expect(await found(phone)).toEqual([person.id]);
      expect(await found(`${phone.slice(0, 4)} ${phone.slice(4, 6)} ${phone.slice(6, 8)} ${phone.slice(8)}`)).toEqual([person.id]);
      expect(await found(international(phone))).toEqual([person.id]);
      expect(await found(`00212${phone.slice(1)}`)).toEqual([person.id]);
      expect(await found(phone.slice(1))).toEqual([person.id]);
    });

    it('finds by CIN and by any document number', async () => {
      expect(await found(cin)).toEqual([person.id]);
      expect(await found(`${cin.slice(0, 2).toLowerCase()} ${cin.slice(2)}`)).toEqual([person.id]);
      expect(await found(passportNo)).toEqual([person.id]);
      expect(await found(passportNo.toLowerCase())).toEqual([person.id]);

      const card = uniq('RC').toUpperCase();
      const added = await a.api.post(`/persons/${person.id}/documents`, { kind: 'residence_card', number: card });
      expect(added.status).toBe(200);
      expect(await found(card)).toEqual([person.id]);
    });

    it('treats % and _ as plain characters', async () => {
      expect(await found('%')).toEqual([]);
      expect(await found('_____')).toEqual([]);
    });

    it('filters and pages the list', async () => {
      const city = uniq('Ville');
      const one = await createPerson(a.api, { last_name: 'Aaa', first_name: uniq('Ali'), city, sex: 'M' });
      const two = await createPerson(a.api, { last_name: 'Bbb', first_name: uniq('Aya'), city, sex: 'F', marketing_consent: true });

      const all = await a.api.get(`/persons?city=${city.toUpperCase()}`);
      expect(all.body.items.map((p: any) => p.id)).toEqual([one.id, two.id]);
      expect((await a.api.get(`/persons?city=${city}&sex=F`)).body.items.map((p: any) => p.id)).toEqual([two.id]);
      expect((await a.api.get(`/persons?city=${city}&marketing_consent=false`)).body.items.map((p: any) => p.id)).toEqual([one.id]);
      expect((await a.api.get(`/persons?city=${city}&branch_id=${a.branchId}`)).body.total).toBe(2);
      expect((await a.api.get(`/persons?city=${city}&branch_id=${randomUUID()}`)).body.total).toBe(0);

      const page = await a.api.get(`/persons?city=${city}&limit=1&offset=1`);
      expect(page.body.total).toBe(2);
      expect(page.body.items.map((p: any) => p.id)).toEqual([two.id]);

      expect((await a.api.get('/persons?sex=X')).status).toBe(400);
    });
  });

  describe('changes', () => {
    it('updates a person and says what changed in the journal', async () => {
      const person = await createPerson(a.api, { first_name: 'Hamza', city: 'Rabat' });
      const phone = mobile();
      const res = await a.api.patch(`/persons/${person.id}`, { phone, city: 'Rabat', profession: 'Pharmacien', address: '' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ phone: international(phone), city: 'Rabat', profession: 'Pharmacien', address: null, first_name: 'Hamza' });

      const lines = await journal(a, 'person.updated', person.id);
      expect(lines).toHaveLength(1);
      expect(lines[0].detail.changed.sort()).toEqual(['phone', 'profession']);

      // Sending the same values again changes nothing and writes nothing.
      expect((await a.api.patch(`/persons/${person.id}`, { profession: 'Pharmacien' })).status).toBe(200);
      expect(await journal(a, 'person.updated', person.id)).toHaveLength(1);
    });

    it('dates the marketing consent when it is given and clears it when it is taken back', async () => {
      const person = await createPerson(a.api);
      expect(person.consent_at).toBeNull();
      const given = await a.api.patch(`/persons/${person.id}`, { marketing_consent: true });
      expect(given.body.consent_at).not.toBeNull();
      const withdrawn = await a.api.patch(`/persons/${person.id}`, { marketing_consent: false });
      expect(withdrawn.body).toMatchObject({ marketing_consent: false, consent_at: null });
    });

    it('archives and restores instead of deleting', async () => {
      const person = await createPerson(a.api, { last_name: uniq('Archive') });
      const archived = await a.api.patch(`/persons/${person.id}`, { is_archived: true });
      expect(archived.body.is_archived).toBe(true);
      expect((await a.api.get(`/persons?q=${person.last_name}`)).body.total).toBe(0);
      expect((await a.api.get(`/persons?q=${person.last_name}&is_archived=true`)).body.items.map((p: any) => p.id)).toEqual([person.id]);
      expect((await a.api.get(`/persons/${person.id}`)).status).toBe(200);
      expect(await journal(a, 'person.archived', person.id)).toHaveLength(1);

      await a.api.patch(`/persons/${person.id}`, { is_archived: false });
      expect((await a.api.get(`/persons?q=${person.last_name}`)).body.total).toBe(1);
      expect(await journal(a, 'person.restored', person.id)).toHaveLength(1);
      expect((await a.api.del(`/persons/${person.id}`)).status).toBe(404);
    });

    it('refuses a change that breaks a rule', async () => {
      const cin = cinNo();
      await createPerson(a.api, { cin });
      const person = await createPerson(a.api, { sex: 'M', civility: 'M' });

      const taken = await a.api.patch(`/persons/${person.id}`, { cin: cin.toLowerCase() });
      expect(taken.status).toBe(409);
      expect(taken.body.error.code).toBe('duplicate');

      const mismatch = await a.api.patch(`/persons/${person.id}`, { civility: 'MME' });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.error.code).toBe('civility_sex_mismatch');
      const both = await a.api.patch(`/persons/${person.id}`, { civility: 'MME', sex: 'F' });
      expect(both.body).toMatchObject({ civility: 'MME', sex: 'F' });

      expect((await a.api.patch(`/persons/${person.id}`, { first_name: '' })).status).toBe(400);
      expect((await a.api.patch(`/persons/${person.id}`, { force: true })).status).toBe(400);
      expect((await a.api.patch(`/persons/${person.id}`, { branch_id: randomUUID() })).status).toBe(404);
      expect((await a.api.patch(`/persons/${randomUUID()}`, { city: 'Oujda' })).status).toBe(404);
      expect((await a.api.get(`/persons/${randomUUID()}`)).status).toBe(404);
      expect((await a.api.get('/persons/pas-un-id')).status).toBe(400);
    });
  });

  describe('documents', () => {
    const MRZ1 = 'P<MARBENALI<<FATIMA<ZAHRA<<<<<<<<<<<<<<<<<<<';
    const MRZ2 = 'AB12345674MAR8503049F3204305<<<<<<<<<<<<<<04';

    it('needs a number and an expiry date on a passport', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      for (const body of [
        { kind: 'passport', number: uniq('P') },
        { kind: 'passport', expires_on: '2031-06-30' },
        { kind: 'passport', number: '', expires_on: '2031-06-30' },
      ]) {
        const res = await a.api.post(url, body);
        expect(res.status, JSON.stringify(body)).toBe(422);
        expect(res.body.error.code).toBe('passport_incomplete');
      }
      expect((await a.api.get(url)).body).toEqual({ items: [], total: 0 });
    });

    it('adds a passport with its optional MRZ lines, and other papers without a date', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const number = uniq('P').toUpperCase();
      const passport = await a.api.post(url, {
        kind: 'passport',
        number: number.toLowerCase(),
        issuing_country: 'mar',
        issued_on: '2027-05-01',
        expires_on: '2032-04-30',
        surname_latin: 'BENALI',
        given_names_latin: 'FATIMA ZAHRA',
        mrz_line1: MRZ1.toLowerCase(),
        mrz_line2: MRZ2,
        is_primary: true,
      });
      expect(passport.status).toBe(200);
      expect(passport.body).toMatchObject({ person_id: person.id, kind: 'passport', number, issuing_country: 'MAR', issued_on: '2027-05-01', expires_on: '2032-04-30', mrz_line1: MRZ1, mrz_line2: MRZ2, is_primary: true });
      expect(await journal(a, 'person.document_added', passport.body.id)).toHaveLength(1);

      const noMrz = await a.api.post(url, { kind: 'passport', number: uniq('P'), expires_on: '2030-01-01' });
      expect(noMrz.status).toBe(200);
      expect(noMrz.body).toMatchObject({ mrz_line1: null, mrz_line2: null, is_primary: false });

      const book = await a.api.post(url, { kind: 'family_book', notes: 'Original vu au guichet' });
      expect(book.status).toBe(200);
      expect(book.body).toMatchObject({ kind: 'family_book', number: null, expires_on: null });

      const list = await a.api.get(url);
      expect(list.body.total).toBe(3);
      // Passports first, the main one on top.
      expect(list.body.items.map((d: any) => d.id)).toEqual([passport.body.id, noMrz.body.id, book.body.id]);
      expect((await a.api.get(`/persons/${person.id}`)).body.documents).toHaveLength(3);
    });

    it('refuses a document that breaks a rule', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const number = uniq('P').toUpperCase();
      expect((await a.api.post(url, { kind: 'passport', number, expires_on: '2031-06-30' })).status).toBe(200);

      const twice = await a.api.post(url, { kind: 'passport', number: number.toLowerCase(), expires_on: '2031-06-30' });
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('duplicate');

      const shortMrz = await a.api.post(url, { kind: 'passport', number: uniq('P'), expires_on: '2031-06-30', mrz_line1: 'P<MARBENALI<<FATIMA<<<<<<<<<<<<<<<<' });
      expect(shortMrz.status).toBe(422);
      expect(shortMrz.body.error.code).toBe('bad_mrz');

      const dates = await a.api.post(url, { kind: 'cin', number: uniq('C'), issued_on: '2030-01-01', expires_on: '2030-01-01' });
      expect(dates.status).toBe(422);
      expect(dates.body.error.code).toBe('bad_dates');

      for (const body of [
        { kind: 'driving_licence', number: 'X123456' },
        { number: 'X123456' },
        { kind: 'cin', number: 'X!' },
        { kind: 'passport', number: 'AB123456', expires_on: '2031-02-30' },
        { kind: 'passport', number: 'AB123456', expires_on: '2031-06-30', mrz_line1: 'p<mar benali ? fatima' },
        { kind: 'cin', number: 'AB123456', issuing_country: 'Maroc' },
        { kind: 'cin', number: 'AB123456', colour: 'green' },
      ]) {
        expect((await a.api.post(url, body)).status, JSON.stringify(body)).toBe(400);
      }
      expect((await a.api.post(`/persons/${randomUUID()}/documents`, { kind: 'cin', number: 'AB123456' })).status).toBe(404);
    });

    it('keeps one main document per kind', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const first = await a.api.post(url, { kind: 'passport', number: uniq('P'), expires_on: '2028-01-01', is_primary: true });
      const second = await a.api.post(url, { kind: 'passport', number: uniq('P'), expires_on: '2034-01-01', is_primary: true });
      const card = await a.api.post(url, { kind: 'cin', number: uniq('C'), is_primary: true });
      const byId = async () => Object.fromEntries((await a.api.get(url)).body.items.map((d: any) => [d.id, d.is_primary]));
      expect(await byId()).toEqual({ [first.body.id]: false, [second.body.id]: true, [card.body.id]: true });

      const back = await a.api.patch(`${url}/${first.body.id}`, { is_primary: true });
      expect(back.status).toBe(200);
      expect(await byId()).toEqual({ [first.body.id]: true, [second.body.id]: false, [card.body.id]: true });
    });

    it('updates a document under the same rules', async () => {
      const person = await createPerson(a.api);
      const other = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const number = uniq('P').toUpperCase();
      const passport = (await a.api.post(url, { kind: 'passport', number, expires_on: '2031-06-30' })).body;
      const older = (await a.api.post(url, { kind: 'passport', number: uniq('P'), expires_on: '2026-01-01' })).body;

      const res = await a.api.patch(`${url}/${passport.id}`, { expires_on: '2031-07-31', notes: 'Renouvelé' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ expires_on: '2031-07-31', notes: 'Renouvelé', number });
      const lines = await journal(a, 'person.document_updated', passport.id);
      expect(lines).toHaveLength(1);
      expect(lines[0].detail.changed.sort()).toEqual(['expires_on', 'notes']);

      const noDate = await a.api.patch(`${url}/${passport.id}`, { expires_on: null });
      expect(noDate.status).toBe(422);
      expect(noDate.body.error.code).toBe('passport_incomplete');

      const sameNumber = await a.api.patch(`${url}/${older.id}`, { number });
      expect(sameNumber.status).toBe(409);
      expect(sameNumber.body.error.code).toBe('duplicate');

      const dates = await a.api.patch(`${url}/${passport.id}`, { issued_on: '2031-07-31' });
      expect(dates.status).toBe(422);
      expect(dates.body.error.code).toBe('bad_dates');

      // A document is reached through its own person only.
      expect((await a.api.patch(`/persons/${other.id}/documents/${passport.id}`, { notes: 'x' })).status).toBe(404);
      expect((await a.api.del(`/persons/${other.id}/documents/${passport.id}`)).status).toBe(404);
      expect((await a.api.patch(`${url}/${randomUUID()}`, { notes: 'x' })).status).toBe(404);
    });

    it('takes as scan only a file uploaded for that person or that document', async () => {
      const person = await createPerson(a.api);
      const other = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const file = (entityType: string, entityId: string) =>
        a.tenant((db) => db.insert('attachment', { entity_type: entityType, entity_id: entityId, file_name: 'scan.png', mime_type: 'image/png', size_bytes: 68, storage_key: `${a.agencyId}/${randomUUID()}` }));
      const own = await file('person', person.id);
      const foreign = await file('person', other.id);

      const ok = await a.api.post(url, { kind: 'cin', number: uniq('C'), attachment_id: own.id });
      expect(ok.status).toBe(200);
      expect(ok.body.attachment_id).toBe(own.id);

      for (const attachmentId of [foreign.id, randomUUID()]) {
        const res = await a.api.post(url, { kind: 'vaccination', attachment_id: attachmentId });
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('bad_attachment');
      }

      const ofDocument = await file('person_document', ok.body.id);
      const patched = await a.api.patch(`${url}/${ok.body.id}`, { attachment_id: ofDocument.id });
      expect(patched.status).toBe(200);
      const wrong = await a.api.patch(`${url}/${ok.body.id}`, { attachment_id: foreign.id });
      expect(wrong.status).toBe(422);
      expect(wrong.body.error.code).toBe('bad_attachment');

      // A document that still has files of its own is not deleted from under them.
      const refused = await a.api.del(`${url}/${ok.body.id}`);
      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe('document_has_files');
      expect(refused.body.error.details.files).toBe(1);
    });

    it('deletes a document', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}/documents`;
      const doc = (await a.api.post(url, { kind: 'vaccination', notes: 'Méningite ACWY' })).body;
      const res = await a.api.del(`${url}/${doc.id}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
      expect((await a.api.get(url)).body.total).toBe(0);
      expect(await journal(a, 'person.document_deleted', doc.id)).toHaveLength(1);
      expect((await a.api.del(`${url}/${doc.id}`)).status).toBe(404);
    });

    it('checks that the newest passport is valid long enough after a date', async () => {
      const person = await createPerson(a.api);
      const url = `/persons/${person.id}`;

      const none = await a.api.get(`${url}/passport-check?on=2030-01-01&months=6`);
      expect(none.status).toBe(200);
      expect(none.body).toEqual({ ok: false, passport: null, expires_on: null, reason: 'no_passport', on: '2030-01-01', months: 6, required_until: '2030-07-01' });

      const passport = (await a.api.post(`${url}/documents`, { kind: 'passport', number: uniq('P'), expires_on: '2030-06-15' })).body;

      // Valid when it expires at least `months` after `on`: 15 December + 6 months is the very day it expires.
      const exact = await a.api.get(`${url}/passport-check?on=2029-12-15&months=6`);
      expect(exact.body).toMatchObject({ ok: true, expires_on: '2030-06-15', reason: null, required_until: '2030-06-15' });
      expect(exact.body.passport.id).toBe(passport.id);

      const oneDayShort = await a.api.get(`${url}/passport-check?on=2029-12-16&months=6`);
      expect(oneDayShort.body).toMatchObject({ ok: false, reason: 'expires_too_soon', expires_on: '2030-06-15', required_until: '2030-06-16' });

      const expired = await a.api.get(`${url}/passport-check?on=2030-06-16&months=0`);
      expect(expired.body).toMatchObject({ ok: false, reason: 'expired' });
      expect((await a.api.get(`${url}/passport-check?on=2030-06-15&months=0`)).body.ok).toBe(true);

      // Six months is the agency's setting when `months` is not given.
      expect((await a.api.get(`${url}/passport-check?on=2029-12-16`)).body).toMatchObject({ ok: false, months: 6 });
      const today = await a.api.get(`${url}/passport-check`);
      expect(today.body.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      // A renewed passport takes over; the old one stays on file.
      const renewed = (await a.api.post(`${url}/documents`, { kind: 'passport', number: uniq('P'), expires_on: '2035-06-15' })).body;
      const after = await a.api.get(`${url}/passport-check?on=2029-12-16&months=6`);
      expect(after.body).toMatchObject({ ok: true, expires_on: '2035-06-15', reason: null });
      expect(after.body.passport.id).toBe(renewed.id);

      for (const query of ['on=16/12/2029', 'on=2029-02-30', 'months=six', 'months=-1', 'months=1.5']) {
        expect((await a.api.get(`${url}/passport-check?${query}`)).status, query).toBe(400);
      }
      expect((await a.api.get(`/persons/${randomUUID()}/passport-check`)).status).toBe(404);
    });
  });

  describe('relations', () => {
    const rows = (personId: string, relatedId: string) =>
      a.tenant((db) => db.query('SELECT person_id, related_person_id, relation FROM person_relation WHERE (person_id = $1 AND related_person_id = $2) OR (person_id = $2 AND related_person_id = $1) ORDER BY relation', [personId, relatedId]));

    it('writes a relation from both sides and names the other person', async () => {
      const husband = await createPerson(a.api, { first_name: 'Driss', sex: 'M' });
      const wife = await createPerson(a.api, { first_name: 'Latifa', sex: 'F' });

      const res = await a.api.post(`/persons/${wife.id}/relations`, { related_person_id: husband.id, relation: 'spouse', notes: 'Livret de famille vu' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ person_id: wife.id, related_person_id: husband.id, relation: 'spouse', inverse_relation: 'spouse', inferred: false, notes: 'Livret de famille vu' });
      expect(res.body.related_person).toMatchObject({ id: husband.id, first_name: 'Driss', last_name: husband.last_name, sex: 'M' });
      expect(await rows(wife.id, husband.id)).toHaveLength(2);

      const seenByHusband = await a.api.get(`/persons/${husband.id}/relations`);
      expect(seenByHusband.body.total).toBe(1);
      expect(seenByHusband.body.items[0]).toMatchObject({ person_id: husband.id, related_person_id: wife.id, relation: 'spouse', inferred: false });
      expect(seenByHusband.body.items[0].related_person.first_name).toBe('Latifa');
      expect((await a.api.get(`/persons/${husband.id}`)).body.relations).toHaveLength(1);

      const lines = await journal(a, 'person.relation_added', wife.id);
      expect(lines).toHaveLength(1);
      expect(lines[0].detail).toMatchObject({ related_person_id: husband.id, relation: 'spouse', inverse_relation: 'spouse' });
    });

    it('uses the inverse of each relation on the other side', async () => {
      const father = await createPerson(a.api, { first_name: 'Brahim', sex: 'M' });
      const mother = await createPerson(a.api, { first_name: 'Zineb', sex: 'F' });
      const daughter = await createPerson(a.api, { first_name: 'Salma', sex: 'F' });
      const grandmother = await createPerson(a.api, { first_name: 'Rkia', sex: 'F' });
      const relationSeenFrom = async (personId: string, otherId: string) =>
        (await a.api.get(`/persons/${personId}/relations`)).body.items.filter((r: any) => r.related_person_id === otherId).map((r: any) => r.relation).sort();

      // "Brahim is the parent of Salma."
      const parent = await a.api.post(`/persons/${daughter.id}/relations`, { related_person_id: father.id, relation: 'parent' });
      expect(parent.body.inverse_relation).toBe('child');
      expect(await relationSeenFrom(father.id, daughter.id)).toEqual(['child']);

      const grand = await a.api.post(`/persons/${daughter.id}/relations`, { related_person_id: grandmother.id, relation: 'grandparent' });
      expect(grand.body.inverse_relation).toBe('grandchild');
      expect(await relationSeenFrom(grandmother.id, daughter.id)).toEqual(['grandchild']);

      // "Brahim is the mahram of Salma": she is his ward.
      const mahram = await a.api.post(`/persons/${daughter.id}/relations`, { related_person_id: father.id, relation: 'mahram' });
      expect(mahram.body.inverse_relation).toBe('ward');
      expect(await relationSeenFrom(father.id, daughter.id)).toEqual(['child', 'ward']);

      // "Salma is the ward of Zineb": a woman who looks after a ward is her guardian, not her mahram.
      const wardOfMother = await a.api.post(`/persons/${mother.id}/relations`, { related_person_id: daughter.id, relation: 'ward' });
      expect(wardOfMother.body.inverse_relation).toBe('guardian');
      expect(await relationSeenFrom(daughter.id, mother.id)).toEqual(['guardian']);

      // The same sentence about a man makes him the mahram.
      const niece = await createPerson(a.api, { first_name: 'Hiba', sex: 'F' });
      const wardOfFather = await a.api.post(`/persons/${father.id}/relations`, { related_person_id: niece.id, relation: 'ward' });
      expect(wardOfFather.body.inverse_relation).toBe('mahram');
      expect(await relationSeenFrom(niece.id, father.id)).toEqual(['mahram']);
    });

    it('refuses a relation to oneself, a relation recorded twice, and a mahram who is a woman', async () => {
      const man = await createPerson(a.api, { sex: 'M' });
      const woman = await createPerson(a.api, { sex: 'F' });
      const url = `/persons/${woman.id}/relations`;

      const self = await a.api.post(url, { related_person_id: woman.id, relation: 'sibling' });
      expect(self.status).toBe(422);
      expect(self.body.error.code).toBe('self_relation');

      expect((await a.api.post(url, { related_person_id: man.id, relation: 'sibling' })).status).toBe(200);
      const twice = await a.api.post(url, { related_person_id: man.id, relation: 'sibling' });
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('duplicate');
      // The other side was written with the first: recording it from there is the same relation again.
      const fromOtherSide = await a.api.post(`/persons/${man.id}/relations`, { related_person_id: woman.id, relation: 'sibling' });
      expect(fromOtherSide.status).toBe(409);
      expect(await rows(woman.id, man.id)).toHaveLength(2);

      const notAMan = await a.api.post(`/persons/${man.id}/relations`, { related_person_id: woman.id, relation: 'mahram' });
      expect(notAMan.status).toBe(422);
      expect(notAMan.body.error.code).toBe('mahram_must_be_male');

      expect((await a.api.post(url, { related_person_id: randomUUID(), relation: 'sibling' })).status).toBe(404);
      expect((await a.api.post(`/persons/${randomUUID()}/relations`, { related_person_id: man.id, relation: 'sibling' })).status).toBe(404);
      expect((await a.api.post(url, { related_person_id: man.id, relation: 'cousin' })).status).toBe(400);
      expect((await a.api.post(url, { relation: 'sibling' })).status).toBe(400);
    });

    it('deletes both sides of a relation', async () => {
      const man = await createPerson(a.api, { sex: 'M' });
      const woman = await createPerson(a.api, { sex: 'F' });
      const spouse = (await a.api.post(`/persons/${woman.id}/relations`, { related_person_id: man.id, relation: 'spouse' })).body;
      const mahram = (await a.api.post(`/persons/${woman.id}/relations`, { related_person_id: man.id, relation: 'mahram' })).body;
      expect(await rows(woman.id, man.id)).toHaveLength(4);

      // Not reachable through someone who is no part of it.
      const stranger = await createPerson(a.api);
      expect((await a.api.del(`/persons/${stranger.id}/relations/${spouse.id}`)).status).toBe(404);

      const res = await a.api.del(`/persons/${woman.id}/relations/${spouse.id}`);
      expect(res.status).toBe(200);
      expect((await rows(woman.id, man.id)).map((r) => r.relation)).toEqual(['mahram', 'ward']);
      expect((await a.api.get(`/persons/${man.id}/relations`)).body.items.map((r: any) => r.relation)).toEqual(['ward']);
      const lines = await journal(a, 'person.relation_removed', woman.id);
      expect(lines[0].detail).toMatchObject({ related_person_id: man.id, relation: 'spouse', inverse_removed: ['spouse'] });

      // The row can be deleted from either person's file.
      expect((await a.api.del(`/persons/${man.id}/relations/${mahram.id}`)).status).toBe(200);
      expect(await rows(woman.id, man.id)).toHaveLength(0);
      expect((await a.api.del(`/persons/${woman.id}/relations/${mahram.id}`)).status).toBe(404);
    });

    it('shows a relation written from one side only', async () => {
      const uncle = await makePerson(a, { first_name: 'Abdelkader', sex: 'M' });
      const nephew = await makePerson(a, { first_name: 'Ilyas', sex: 'M' });
      // "Abdelkader is the guardian of Ilyas", imported without its other side.
      await a.tenant((db) => db.insert('person_relation', { person_id: nephew.id, related_person_id: uncle.id, relation: 'guardian' }));
      const seen = await a.api.get(`/persons/${uncle.id}/relations`);
      expect(seen.body.items).toHaveLength(1);
      expect(seen.body.items[0]).toMatchObject({ person_id: uncle.id, related_person_id: nephew.id, relation: 'ward', inferred: true });
    });
  });

  describe('history', () => {
    it('lists the bookings, payments and leads of a person, each under its own right', async () => {
      const customer = await makePerson(a, { first_name: 'Abdellah' });
      const dep = await makeDeparture(a);
      const { booking, travellers } = await makeBooking(a, dep, [{ person_id: customer.id }, { first_name: 'Compagnon' }]);
      const companion = travellers[1].person;
      await a.tenant(async (db) => {
        await db.insert('payment', { branch_id: a.branchId, receipt_no: uniq('RC-'), payer_person_id: customer.id, payer_name: 'Abdellah', method: 'transfer', amount_minor: 500000 });
        await db.insert('lead', { branch_id: a.branchId, person_id: customer.id, full_name: 'Abdellah', source: 'walk_in', interest_kind: 'umrah' });
      });

      const res = await a.api.get(`/persons/${customer.id}/history`);
      expect(res.status).toBe(200);
      expect(res.body.bookings).toHaveLength(1);
      expect(res.body.bookings[0]).toMatchObject({
        id: booking.id,
        ref: booking.ref,
        kind: 'umrah',
        status: 'confirmed',
        total_minor: booking.total_minor,
        is_customer: true,
        is_traveller: true,
        pax_type: 'adult',
        departure_id: dep.departure.id,
        departure_code: dep.departure.code,
        departure_title: 'Omra test',
        departs_on: dep.departure.departs_on,
      });
      expect(res.body.payments).toHaveLength(1);
      expect(res.body.payments[0]).toMatchObject({ method: 'transfer', amount_minor: 500000, status: 'valid' });
      expect(res.body.leads).toHaveLength(1);
      expect(res.body.leads[0]).toMatchObject({ status: 'new', source: 'walk_in', interest_kind: 'umrah' });
      expect((await a.api.get(`/persons/${customer.id}`)).body.counts).toMatchObject({ bookings_as_customer: 1, bookings_as_traveller: 1, payments: 1, leads: 1 });

      // Someone who only travels on another person's booking.
      const asTraveller = await a.api.get(`/persons/${companion.id}/history`);
      expect(asTraveller.body.bookings).toHaveLength(1);
      expect(asTraveller.body.bookings[0]).toMatchObject({ id: booking.id, is_customer: false, is_traveller: true });
      expect(asTraveller.body.payments).toEqual([]);
      expect(asTraveller.body.leads).toEqual([]);

      // The customer file does not show bookings or payments to someone who may not read them.
      const code = uniq('crm_only_');
      await a.tenant((db) => db.insert('role', { code, name: 'Accueil', permissions: ['crm.read'] }));
      const reception = await a.userWithRole(code);
      const limited = await reception.api.get(`/persons/${customer.id}/history`);
      expect(limited.status).toBe(200);
      expect(limited.body.bookings).toBeNull();
      expect(limited.body.payments).toBeNull();
      expect(limited.body.leads).toHaveLength(1);

      expect((await a.api.get(`/persons/${randomUUID()}/history`)).status).toBe(404);
    });

    it('keeps to the branches of the reader', async () => {
      const second = await a.tenant((db) => db.insert('branch', { code: uniq('B').slice(0, 10), name: 'Agence Tanger', city: 'Tanger' }));
      const customer = await makePerson(a);
      const dep = await makeDeparture(a);
      await makeBooking(a, dep, [{ person_id: customer.id }]);
      await a.tenant((db) => db.insert('lead', { branch_id: a.branchId, person_id: customer.id, full_name: 'Client du siège' }));

      const elsewhere = await a.userWithRole('sales_agent', { branchId: second.id });
      const res = await elsewhere.api.get(`/persons/${customer.id}/history`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ bookings: [], payments: [], leads: [] });
    });
  });

  describe('organisations', () => {
    it('creates, lists, updates, archives and deletes an organisation', async () => {
      const name = uniq('Association Al Amal ');
      const created = await a.api.post('/organisations', { name, kind: 'association', ice: '001234567000089', city: 'Meknès', contact_name: 'Hassan Chraibi', phone: '0535 12 34 56', email: 'Contact@AlAmal.example.test', notes: '' });
      expect(created.status).toBe(200);
      expect(created.body).toMatchObject({ name, kind: 'association', ice: '001234567000089', city: 'Meknès', phone: '+212535123456', email: 'contact@alamal.example.test', notes: null, is_archived: false, booking_count: 0 });
      const id = created.body.id;
      expect(await journal(a, 'organisation.created', id)).toHaveLength(1);

      expect((await a.api.get(`/organisations/${id}`)).body.name).toBe(name);
      expect((await a.api.get(`/organisations?q=${encodeURIComponent(name.slice(0, 22))}`)).body.items.map((o: any) => o.id)).toContain(id);
      expect((await a.api.get(`/organisations?q=${encodeURIComponent(name)}&kind=school`)).body.total).toBe(0);
      expect((await a.api.get(`/organisations?q=${encodeURIComponent(name)}&city=meknès`)).body.total).toBe(1);
      expect((await a.api.get('/organisations?q=Chraibi&kind=association')).body.items.map((o: any) => o.id)).toContain(id);

      const patched = await a.api.patch(`/organisations/${id}`, { contact_name: 'Meryem Chraibi', rc: '4521' });
      expect(patched.body).toMatchObject({ contact_name: 'Meryem Chraibi', rc: '4521', name });
      expect((await journal(a, 'organisation.updated', id))[0].detail.changed.sort()).toEqual(['contact_name', 'rc']);

      const archived = await a.api.patch(`/organisations/${id}`, { is_archived: true });
      expect(archived.body.is_archived).toBe(true);
      expect((await a.api.get(`/organisations?q=${encodeURIComponent(name)}`)).body.total).toBe(0);
      expect((await a.api.get(`/organisations?q=${encodeURIComponent(name)}&is_archived=true`)).body.total).toBe(1);
      expect(await journal(a, 'organisation.archived', id)).toHaveLength(1);

      const removed = await a.api.del(`/organisations/${id}`);
      expect(removed.status).toBe(200);
      expect((await a.api.get(`/organisations/${id}`)).status).toBe(404);
      expect(await journal(a, 'organisation.deleted', id)).toHaveLength(1);
    });

    it('refuses invalid input and the deletion of an organisation a booking names', async () => {
      for (const body of [{}, { name: '' }, { name: 'École Ibn Sina', kind: 'club' }, { name: 'École Ibn Sina', ice: '12345' }, { name: 'École Ibn Sina', phone: 'standard' }, { name: 'École Ibn Sina', siret: '1' }]) {
        expect((await a.api.post('/organisations', body)).status, JSON.stringify(body)).toBe(400);
      }
      expect((await a.api.patch(`/organisations/${randomUUID()}`, { city: 'Safi' })).status).toBe(404);
      expect((await a.api.del(`/organisations/${randomUUID()}`)).status).toBe(404);

      const org = (await a.api.post('/organisations', { name: uniq('École Ibn Sina ') })).body;
      expect(org.kind).toBe('company');
      const dep = await makeDeparture(a);
      await makeBooking(a, dep, [{}], { organisation_id: org.id });
      expect((await a.api.get(`/organisations/${org.id}`)).body.booking_count).toBe(1);

      const refused = await a.api.del(`/organisations/${org.id}`);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('still_referenced');
      expect((await a.api.get(`/organisations/${org.id}`)).status).toBe(200);
    });
  });

  describe('permissions', () => {
    it('lets a sales agent read and write, a cashier and a viewer only read, and keeps a guide out', async () => {
      const person = await createPerson(a.api, { sex: 'M' });
      const relative = await createPerson(a.api, { sex: 'F' });
      const doc = (await a.api.post(`/persons/${person.id}/documents`, { kind: 'cin', number: uniq('C') })).body;
      const relation = (await a.api.post(`/persons/${person.id}/relations`, { related_person_id: relative.id, relation: 'sibling' })).body;
      const org = (await a.api.post('/organisations', { name: uniq('Société ') })).body;

      const reads = [
        '/persons',
        '/persons/duplicates?first_name=Ahmed',
        `/persons/${person.id}`,
        `/persons/${person.id}/documents`,
        `/persons/${person.id}/passport-check`,
        `/persons/${person.id}/relations`,
        `/persons/${person.id}/history`,
        '/organisations',
        `/organisations/${org.id}`,
      ];
      const writes: Array<(api: Client) => Promise<{ status: number }>> = [
        (api) => api.post('/persons', { first_name: 'Yassine', last_name: uniq('Refuse') }),
        (api) => api.patch(`/persons/${person.id}`, { city: 'Tétouan' }),
        (api) => api.post(`/persons/${person.id}/documents`, { kind: 'photo' }),
        (api) => api.patch(`/persons/${person.id}/documents/${doc.id}`, { notes: 'vu' }),
        (api) => api.del(`/persons/${person.id}/documents/${doc.id}`),
        (api) => api.post(`/persons/${person.id}/relations`, { related_person_id: relative.id, relation: 'other_family' }),
        (api) => api.del(`/persons/${person.id}/relations/${relation.id}`),
        (api) => api.post('/organisations', { name: uniq('Société ') }),
        (api) => api.patch(`/organisations/${org.id}`, { city: 'Tétouan' }),
        (api) => api.del(`/organisations/${org.id}`),
      ];

      for (const code of ['cashier', 'viewer']) {
        const reader = await a.userWithRole(code);
        for (const url of reads) expect((await reader.api.get(url)).status, `${code} GET ${url}`).toBe(200);
        for (const [i, write] of writes.entries()) expect((await write(reader.api)).status, `${code} write ${i}`).toBe(403);
      }

      const guide = await a.userWithRole('guide');
      for (const url of reads) expect((await guide.api.get(url)).status, `guide GET ${url}`).toBe(403);
      for (const [i, write] of writes.entries()) expect((await write(guide.api)).status, `guide write ${i}`).toBe(403);

      const anonymous = makeClient(a.app);
      expect((await anonymous.get('/persons')).status).toBe(401);
      expect((await anonymous.post('/persons', { first_name: 'Yassine', last_name: 'Anonyme' })).status).toBe(401);

      // Nothing above changed anything.
      expect((await a.api.get(`/persons/${person.id}`)).body).toMatchObject({ city: null });
      expect((await a.api.get(`/persons/${person.id}/documents`)).body.total).toBe(1);

      const agent = await a.userWithRole('sales_agent');
      for (const url of reads) expect((await agent.api.get(url)).status, `sales_agent GET ${url}`).toBe(200);
      for (const [i, write] of writes.entries()) expect((await write(agent.api)).status, `sales_agent write ${i}`).toBe(200);
      const made = (await agent.api.get(`/persons?q=Refuse&city=`)).body;
      expect(made.items.some((p: any) => p.created_by === agent.userId)).toBe(true);
    });
  });

  describe('tenant isolation', () => {
    it('keeps the persons, documents, relations and organisations of one agency out of reach of another', async () => {
      const b = await makeAgency({ tradeName: 'Autre Agence' });
      const cin = cinNo();
      const phone = mobile();
      const mine = await createPerson(a.api, { first_name: 'Noureddine', last_name: uniq('Secret'), cin, phone, birth_date: '1970-07-07', passport: { number: uniq('P'), expires_on: '2031-01-01' } });
      const org = (await a.api.post('/organisations', { name: uniq('Confidentiel ') })).body;
      const theirs = await createPerson(b.api, { sex: 'M' });

      expect((await b.api.get(`/persons/${mine.id}`)).status).toBe(404);
      expect((await b.api.patch(`/persons/${mine.id}`, { city: 'Ailleurs' })).status).toBe(404);
      expect((await b.api.get(`/persons/${mine.id}/documents`)).status).toBe(404);
      expect((await b.api.post(`/persons/${mine.id}/documents`, { kind: 'photo' })).status).toBe(404);
      expect((await b.api.del(`/persons/${mine.id}/documents/${mine.documents[0].id}`)).status).toBe(404);
      expect((await b.api.get(`/persons/${mine.id}/passport-check`)).status).toBe(404);
      expect((await b.api.get(`/persons/${mine.id}/relations`)).status).toBe(404);
      expect((await b.api.get(`/persons/${mine.id}/history`)).status).toBe(404);
      expect((await b.api.post(`/persons/${theirs.id}/relations`, { related_person_id: mine.id, relation: 'sibling' })).status).toBe(404);
      expect((await b.api.get(`/organisations/${org.id}`)).status).toBe(404);
      expect((await b.api.patch(`/organisations/${org.id}`, { city: 'Ailleurs' })).status).toBe(404);
      expect((await b.api.del(`/organisations/${org.id}`)).status).toBe(404);

      expect((await b.api.get(`/persons?q=${mine.last_name}`)).body).toEqual({ items: [], total: 0 });
      expect((await b.api.get(`/persons?q=${cin}`)).body.total).toBe(0);
      expect((await b.api.get(`/persons?q=${mine.documents[0].number}`)).body.total).toBe(0);
      expect((await b.api.get(`/organisations?q=Confidentiel`)).body.total).toBe(0);

      // The other agency's records never come back as duplicates, and the same CIN can be recorded there.
      expect((await b.api.get(`/persons/duplicates?cin=${cin}&first_name=Noureddine&phone=${phone}&last_name=${mine.last_name}&birth_date=1970-07-07&passport_number=${mine.documents[0].number}`)).body.total).toBe(0);
      const same = await b.api.post('/persons', { first_name: 'Noureddine', last_name: mine.last_name, cin, phone, birth_date: '1970-07-07' });
      expect(same.status).toBe(200);

      expect((await a.api.get(`/persons/${mine.id}`)).body).toMatchObject({ city: null, last_name: mine.last_name });
    });
  });
});
