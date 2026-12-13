import { randomInt, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Client, type TestAgency, makeAgency, makeBooking, makeClient, makeDeparture, uniq } from './helpers';

async function journal(a: TestAgency, action: string, entityId?: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 AND ($2::uuid IS NULL OR entity_id = $2) ORDER BY id', [action, entityId ?? null]));
}

/** A Moroccan mobile number nobody else in the test file has, in the national form people type. */
function mobile(): string {
  return `06${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
}

const international = (national: string) => `+212${national.slice(1)}`;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const sameInstant = (x: string, y: string) => new Date(x).getTime() === new Date(y).getTime();

async function createLead(api: Client, over: Record<string, unknown> = {}): Promise<any> {
  const res = await api.post('/leads', { full_name: 'Karim Tahiri', phone: mobile(), ...over });
  if (res.status !== 200) throw new Error(`lead not created: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function createPerson(api: Client, over: Record<string, unknown> = {}): Promise<any> {
  const res = await api.post('/persons', { first_name: 'Ahmed', last_name: uniq('Tazi'), ...over });
  if (res.status !== 200) throw new Error(`person not created: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function inactiveUser(a: TestAgency): Promise<string> {
  const user = await a.tenant((db) => db.insert('app_user', { email: `${uniq('ancien')}@example.test`, full_name: 'Ancien Vendeur', password_hash: 'x', branch_id: a.branchId, is_active: false }));
  return user.id;
}

describe('crm: leads', () => {
  let a: TestAgency;
  beforeAll(async () => {
    a = await makeAgency();
  });

  it('opens a lead from a name and a phone', async () => {
    const phone = mobile();
    const followUp = inDays(1);
    const res = await a.api.post('/leads', {
      full_name: '  Karim Tahiri ',
      phone: `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)}`,
      interest_kind: 'umrah',
      interest_detail: 'Omra Ramadan, deux chambres',
      pax_count: 4,
      budget_minor: 8_000_000,
      source: 'whatsapp',
      next_action_at: followUp,
      notes: '',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      full_name: 'Karim Tahiri',
      phone: international(phone),
      person_id: null,
      interest_kind: 'umrah',
      interest_detail: 'Omra Ramadan, deux chambres',
      pax_count: 4,
      budget_minor: 8_000_000,
      source: 'whatsapp',
      status: 'new',
      lost_reason: null,
      notes: null,
      booking_id: null,
      booking_ref: null,
      branch_id: a.branchId,
      assigned_to: a.ownerId,
      assigned_to_name: 'Propriétaire Test',
      created_by: a.ownerId,
      ready_for_booking: false,
      last_activity_at: null,
    });
    expect(sameInstant(res.body.next_action_at, followUp)).toBe(true);
    expect(await journal(a, 'lead.created', res.body.id)).toHaveLength(1);

    const read = await a.api.get(`/leads/${res.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ id: res.body.id, person: null, activities: [] });
  });

  it('opens a lead for a person already on file, with or without a departure', async () => {
    const phone = mobile();
    const person = await createPerson(a.api, { first_name: 'Souad', phone });
    const dep = await makeDeparture(a);
    const lead = await createLead(a.api, { full_name: undefined, phone: undefined, person_id: person.id, departure_id: dep.departure.id });
    expect(lead).toMatchObject({
      person_id: person.id,
      full_name: `Souad ${person.last_name}`,
      phone: international(phone),
      source: 'walk_in',
      departure_id: dep.departure.id,
      departure_code: dep.departure.code,
      departure_title: 'Omra test',
      ready_for_booking: true,
    });
    const read = await a.api.get(`/leads/${lead.id}`);
    expect(read.body.person).toMatchObject({ id: person.id, first_name: 'Souad', phone: international(phone) });

    // A person without a phone can still be followed: they are on file.
    const silent = await createPerson(a.api, { first_name: 'Larbi' });
    expect((await a.api.post('/leads', { person_id: silent.id })).status).toBe(200);
  });

  it('refuses invalid input', async () => {
    const phone = mobile();
    const bad: Record<string, unknown>[] = [
      {},
      { full_name: 'Karim Tahiri' },
      { phone },
      { full_name: '', phone },
      { full_name: 'Karim Tahiri', phone: 'le soir' },
      { full_name: 'Karim Tahiri', phone, pax_count: 0 },
      { full_name: 'Karim Tahiri', phone, pax_count: 2.5 },
      { full_name: 'Karim Tahiri', phone, budget_minor: -1 },
      { full_name: 'Karim Tahiri', phone, source: 'radio' },
      { full_name: 'Karim Tahiri', phone, interest_kind: 'croisiere' },
      { full_name: 'Karim Tahiri', phone, next_action_at: 'demain' },
      { full_name: 'Karim Tahiri', phone, status: 'won' },
      { full_name: 'Karim Tahiri', phone, booking_id: randomUUID() },
      { full_name: 'Karim Tahiri', phone, assigned_to: 'moi' },
    ];
    for (const body of bad) {
      const res = await a.api.post('/leads', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }

    for (const key of ['person_id', 'departure_id', 'assigned_to', 'branch_id']) {
      const res = await a.api.post('/leads', { full_name: 'Karim Tahiri', phone, [key]: randomUUID() });
      expect(res.status, key).toBe(404);
    }

    const gone = await a.api.post('/leads', { full_name: 'Karim Tahiri', phone, assigned_to: await inactiveUser(a) });
    expect(gone.status).toBe(422);
    expect(gone.body.error.code).toBe('user_inactive');
  });

  it('lists the leads with their filters, open follow-ups first', async () => {
    const l = await makeAgency({ tradeName: 'Agence Pistes' });
    const dep = await makeDeparture(l);
    const agent = await l.userWithRole('sales_agent');
    const person = await createPerson(l.api);
    const phone = mobile();

    const amina = await createLead(l.api, { full_name: 'Amina Lahlou', phone, source: 'facebook', departure_id: dep.departure.id, next_action_at: inDays(-2), person_id: person.id });
    const omar = await createLead(l.api, { full_name: 'Omar Kettani', source: 'phone', assigned_to: agent.userId, next_action_at: inDays(3), interest_detail: 'Circuit Turquie' });
    const sara = await createLead(l.api, { full_name: 'Sara Mansouri', source: 'facebook', next_action_at: inDays(-5) });
    const anas = await createLead(l.api, { full_name: 'Anas Fassi', next_action_at: inDays(-1) });
    const later = await createLead(l.api, { full_name: 'Sans Relance' });
    expect((await l.api.post(`/leads/${sara.id}/status`, { status: 'lost', lost_reason: 'Trop cher' })).status).toBe(200);
    expect((await l.api.post(`/leads/${anas.id}/status`, { status: 'quoted' })).status).toBe(200);

    const ids = async (query: string): Promise<string[]> => {
      const res = await l.api.get(`/leads${query}`);
      expect(res.status, query).toBe(200);
      return res.body.items.map((x: any) => x.id);
    };

    const all = await l.api.get('/leads');
    expect(all.body.total).toBe(5);
    expect(all.body.items.map((x: any) => x.id)).toEqual([amina.id, anas.id, omar.id, later.id, sara.id]);
    expect(all.body.items[2]).toMatchObject({ assigned_to: agent.userId, assigned_to_name: 'Test sales_agent' });

    expect(await ids('?status=lost')).toEqual([sara.id]);
    expect(await ids('?status=quoted')).toEqual([anas.id]);
    expect(await ids('?source=facebook')).toEqual([amina.id, sara.id]);
    expect(await ids(`?assigned_to=${agent.userId}`)).toEqual([omar.id]);
    expect(await ids(`?departure_id=${dep.departure.id}`)).toEqual([amina.id]);
    expect(await ids(`?person_id=${person.id}`)).toEqual([amina.id]);
    // Due: the follow-up time has come and the lead is still open (the lost one had its follow-up dropped).
    expect(await ids('?due=true')).toEqual([amina.id, anas.id]);
    expect(await ids(`?due=true&assigned_to=${agent.userId}`)).toEqual([]);
    expect(await ids('?q=lahlou')).toEqual([amina.id]);
    expect(await ids('?q=turquie')).toEqual([omar.id]);
    expect(await ids(`?q=${phone}`)).toEqual([amina.id]);
    expect(await ids(`?q=${encodeURIComponent(international(phone))}`)).toEqual([amina.id]);
    expect(await ids('?q=%25')).toEqual([]);
    expect(await ids('?limit=2&offset=1')).toEqual([anas.id, omar.id]);

    for (const query of ['?status=open', '?source=radio', '?assigned_to=moi', '?due=peut-etre']) {
      expect((await l.api.get(`/leads${query}`)).status, query).toBe(400);
    }
  });

  it('moves a lead through its statuses and refuses the moves that make no sense', async () => {
    const lead = await createLead(a.api, { next_action_at: inDays(2) });
    const url = `/leads/${lead.id}/status`;

    const quoted = await a.api.post(url, { status: 'quoted' });
    expect(quoted.status).toBe(200);
    expect(quoted.body.status).toBe('quoted');
    expect((await journal(a, 'lead.status_changed', lead.id))[0].detail).toMatchObject({ from: 'new', to: 'quoted' });

    const back = await a.api.post(url, { status: 'new' });
    expect(back.status).toBe(422);
    expect(back.body.error.code).toBe('bad_status');
    expect(back.body.error.details).toEqual({ from: 'quoted', to: 'new', allowed: ['contacted', 'lost'] });

    // Won is not something one says: it is what attaching the booking does.
    const won = await a.api.post(url, { status: 'won' });
    expect(won.status).toBe(422);
    expect(won.body.error.code).toBe('booking_required');

    for (const body of [{ status: 'lost' }, { status: 'lost', lost_reason: '' }, { status: 'lost', lost_reason: '   ' }]) {
      const res = await a.api.post(url, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.error.code).toBe('lost_reason_required');
    }
    expect((await a.api.get(`/leads/${lead.id}`)).body.status).toBe('quoted');

    const lost = await a.api.post(url, { status: 'lost', lost_reason: 'A réservé ailleurs' });
    expect(lost.status).toBe(200);
    expect(lost.body).toMatchObject({ status: 'lost', lost_reason: 'A réservé ailleurs', next_action_at: null, ready_for_booking: false });

    const jump = await a.api.post(url, { status: 'quoted' });
    expect(jump.status).toBe(422);
    expect(jump.body.error.code).toBe('bad_status');

    // Saying it again is harmless; the reason of a lost lead can be corrected.
    const before = (await journal(a, 'lead.status_changed', lead.id)).length;
    expect((await a.api.post(url, { status: 'lost' })).body.lost_reason).toBe('A réservé ailleurs');
    expect(await journal(a, 'lead.status_changed', lead.id)).toHaveLength(before);
    expect((await a.api.post(url, { status: 'lost', lost_reason: 'Budget insuffisant' })).body.lost_reason).toBe('Budget insuffisant');
    expect(await journal(a, 'lead.status_changed', lead.id)).toHaveLength(before + 1);

    const reopened = await a.api.post(url, { status: 'contacted' });
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ status: 'contacted', lost_reason: null });

    for (const body of [{}, { status: 'open' }, { status: 'lost', lost_reason: 'x', because: 'y' }]) {
      expect((await a.api.post(url, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await a.api.post(`/leads/${randomUUID()}/status`, { status: 'contacted' })).status).toBe(404);
  });

  it('follows every allowed move and no other', async () => {
    const allowed: Record<string, string[]> = { new: ['contacted', 'quoted', 'lost'], contacted: ['quoted', 'lost'], quoted: ['contacted', 'lost'], lost: ['contacted'] };
    for (const from of Object.keys(allowed)) {
      for (const to of ['new', 'contacted', 'quoted', 'lost']) {
        if (to === from) continue;
        const lead = await createLead(a.api);
        // The starting status is written directly: the moves themselves are what is tested.
        await a.tenant((db) => db.exec('UPDATE lead SET status = $2, lost_reason = $3 WHERE id = $1', [lead.id, from, from === 'lost' ? 'Injoignable' : null]));
        const res = await a.api.post(`/leads/${lead.id}/status`, { status: to, lost_reason: to === 'lost' ? 'Injoignable' : undefined });
        const expected = (allowed[from] as string[]).includes(to) ? 200 : 422;
        expect(res.status, `${from} → ${to}`).toBe(expected);
        if (expected === 422) expect(res.body.error.code).toBe('bad_status');
      }
    }
  });

  it('records activities, and lets them set the next follow-up and advance the lead', async () => {
    const lead = await createLead(a.api);
    const url = `/leads/${lead.id}/activities`;
    const followUp = inDays(2);

    const call = await a.api.post(url, { kind: 'call', body: 'Rappeler après la prière du vendredi', next_action_at: followUp });
    expect(call.status).toBe(200);
    expect(call.body).toMatchObject({ lead_id: lead.id, kind: 'call', body: 'Rappeler après la prière du vendredi', user_id: a.ownerId, user_name: 'Propriétaire Test' });
    expect(call.body.lead.status).toBe('contacted');
    expect(sameInstant(call.body.lead.next_action_at, followUp)).toBe(true);

    // A note changes neither the follow-up nor the status.
    const note = await a.api.post(url, { kind: 'note', body: 'Préfère un hôtel proche du Haram' });
    expect(note.body.lead.status).toBe('contacted');
    expect(sameInstant(note.body.lead.next_action_at, followUp)).toBe(true);

    const visit = await a.api.post(url, { kind: 'visit', at: inDays(-2) });
    expect(visit.status).toBe(200);
    expect(visit.body.body).toBeNull();

    // Sending the quote makes the lead quoted; null takes the follow-up away.
    const quote = await a.api.post(url, { kind: 'quote_sent', body: 'Devis 4 personnes', next_action_at: null });
    expect(quote.body.lead).toMatchObject({ status: 'quoted', next_action_at: null });
    expect((await a.api.post(url, { kind: 'whatsapp' })).body.lead.status).toBe('quoted');

    const list = await a.api.get(url);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(5);
    expect(list.body.items.map((x: any) => x.kind)).toEqual(['whatsapp', 'quote_sent', 'note', 'call', 'visit']);
    expect(list.body.items[0].user_name).toBe('Propriétaire Test');

    const read = await a.api.get(`/leads/${lead.id}`);
    expect(read.body.activities).toHaveLength(5);
    expect(read.body.last_activity_at).not.toBeNull();

    expect(await journal(a, 'lead.activity_added', lead.id)).toHaveLength(5);
    const moves = (await journal(a, 'lead.status_changed', lead.id)).map((line) => `${line.detail.from}>${line.detail.to}`);
    expect(moves).toEqual(['new>contacted', 'contacted>quoted']);

    for (const body of [{}, { kind: 'sms' }, { kind: 'note' }, { kind: 'note', body: '  ' }, { kind: 'call', at: inDays(1) }, { kind: 'call', at: 'hier' }, { kind: 'call', next_action_at: 'lundi' }, { kind: 'call', duration: 5 }]) {
      expect((await a.api.post(url, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await a.api.get(`/leads/${randomUUID()}/activities`)).status).toBe(404);
    expect((await a.api.post(`/leads/${randomUUID()}/activities`, { kind: 'call' })).status).toBe(404);
    expect((await a.api.get(url)).body.total).toBe(5);

    // A closed lead keeps its status whatever is noted on it.
    await a.api.post(`/leads/${lead.id}/status`, { status: 'lost', lost_reason: 'Injoignable' });
    expect((await a.api.post(url, { kind: 'call', body: 'A rappelé pour dire non' })).body.lead.status).toBe('lost');
  });

  describe('convert', () => {
    it('records the person from the name and phone of the lead and makes it ready for a booking', async () => {
      const phone = mobile();
      const family = uniq('Berrada');
      const lead = await createLead(a.api, { full_name: `Hassan El ${family}`, phone, source: 'instagram' });

      const res = await a.api.post(`/leads/${lead.id}/convert`, {});
      expect(res.status).toBe(200);
      expect(res.body.person_created).toBe(true);
      expect(res.body.person).toMatchObject({ first_name: 'Hassan', last_name: `El ${family}`, phone: international(phone), source: 'instagram', branch_id: a.branchId });
      expect(res.body.lead).toMatchObject({ id: lead.id, person_id: res.body.person.id, status: 'contacted', ready_for_booking: true });
      expect(await journal(a, 'person.created', res.body.person.id)).toHaveLength(1);
      const lines = await journal(a, 'lead.converted', lead.id);
      expect(lines).toHaveLength(1);
      expect(lines[0].detail).toEqual({ person_id: res.body.person.id, person_created: true });
      expect((await a.api.get(`/persons/${res.body.person.id}`)).body.counts.leads).toBe(1);

      // Converting again confirms the same person; pointing at another one is refused.
      const again = await a.api.post(`/leads/${lead.id}/convert`, {});
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ person_created: false, person: { id: res.body.person.id } });
      const other = await createPerson(a.api);
      const elsewhere = await a.api.post(`/leads/${lead.id}/convert`, { person_id: other.id });
      expect(elsewhere.status).toBe(422);
      expect(elsewhere.body.error.code).toBe('lead_already_linked');
      expect(elsewhere.body.error.details.person_id).toBe(res.body.person.id);
    });

    it('shows the people who look the same instead of recording one twice', async () => {
      const phone = mobile();
      const known = await createPerson(a.api, { first_name: 'Naima', phone });
      const lead = await createLead(a.api, { full_name: 'Naima Sebti', phone });

      const refused = await a.api.post(`/leads/${lead.id}/convert`, {});
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('possible_duplicate');
      expect(refused.body.error.details.candidates.map((c: any) => [c.id, c.reasons])).toEqual([[known.id, ['phone_first_name']]]);
      expect((await a.api.get(`/leads/${lead.id}`)).body).toMatchObject({ person_id: null, status: 'new' });

      // "It is her": the lead is linked to the person on file.
      const linked = await a.api.post(`/leads/${lead.id}/convert`, { person_id: known.id });
      expect(linked.status).toBe(200);
      expect(linked.body).toMatchObject({ person_created: false, person: { id: known.id }, lead: { person_id: known.id, ready_for_booking: true } });

      // "It is someone else": recorded all the same.
      const second = await createLead(a.api, { full_name: 'Naima Sebti', phone });
      const forced = await a.api.post(`/leads/${second.id}/convert`, { force: true });
      expect(forced.status).toBe(200);
      expect(forced.body.person_created).toBe(true);
      expect(forced.body.person.id).not.toBe(known.id);
    });

    it('takes the details of the person when the lead does not say enough', async () => {
      const phone = mobile();
      const lead = await createLead(a.api, { full_name: 'Moulay', phone });
      const short = await a.api.post(`/leads/${lead.id}/convert`, {});
      expect(short.status).toBe(422);
      expect(short.body.error.code).toBe('person_name_required');

      const family = uniq('Alaoui');
      const res = await a.api.post(`/leads/${lead.id}/convert`, { person: { civility: 'M', first_name: 'Moulay Ismail', last_name: family, birth_date: '1968-09-09', city: 'Meknès' } });
      expect(res.status).toBe(200);
      expect(res.body.person).toMatchObject({ first_name: 'Moulay Ismail', last_name: family, sex: 'M', birth_date: '1968-09-09', city: 'Meknès', phone: international(phone), source: 'walk_in' });
      expect(res.body.person_created).toBe(true);
    });

    it('refuses a conversion that makes no sense', async () => {
      const person = await createPerson(a.api);
      const lead = await createLead(a.api, { full_name: 'Yasmine Chafik' });
      const url = `/leads/${lead.id}/convert`;

      expect((await a.api.post(url, { person_id: person.id, person: { first_name: 'Yasmine', last_name: 'Chafik' } })).status).toBe(400);
      expect((await a.api.post(url, { person: { first_name: 'Yasmine' } })).status).toBe(400);
      expect((await a.api.post(url, { person: { first_name: 'Yasmine', last_name: 'Chafik', force: true } })).status).toBe(400);
      expect((await a.api.post(url, { person_id: 'elle' })).status).toBe(400);
      expect((await a.api.post(url, { person_id: randomUUID() })).status).toBe(404);
      expect((await a.api.post(`/leads/${randomUUID()}/convert`, {})).status).toBe(404);
      const mismatch = await a.api.post(url, { person: { civility: 'M', sex: 'F', first_name: 'Yasmine', last_name: 'Chafik' } });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.error.code).toBe('civility_sex_mismatch');

      await a.api.post(`/leads/${lead.id}/status`, { status: 'lost', lost_reason: 'Annulé' });
      const lost = await a.api.post(url, { person_id: person.id });
      expect(lost.status).toBe(422);
      expect(lost.body.error.code).toBe('bad_status');
      expect((await a.api.get(`/leads/${lead.id}`)).body.person_id).toBeNull();

      // A quoted lead converts and stays quoted.
      const quoted = await createLead(a.api, { full_name: 'Yasmine Chafik' });
      await a.api.post(`/leads/${quoted.id}/status`, { status: 'quoted' });
      const ok = await a.api.post(`/leads/${quoted.id}/convert`, { person_id: person.id });
      expect(ok.body.lead).toMatchObject({ status: 'quoted', person_id: person.id, ready_for_booking: true });
    });
  });

  it('updates a lead and says what changed in the journal', async () => {
    const lead = await createLead(a.api);
    const agent = await a.userWithRole('sales_agent');
    const dep = await makeDeparture(a);
    const person = await createPerson(a.api);
    const followUp = inDays(4);

    const res = await a.api.patch(`/leads/${lead.id}`, {
      full_name: 'Karim Tahiri et famille',
      pax_count: 6,
      source: 'referral',
      assigned_to: agent.userId,
      departure_id: dep.departure.id,
      person_id: person.id,
      next_action_at: followUp,
      notes: 'Recommandé par un ancien pèlerin',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      full_name: 'Karim Tahiri et famille',
      pax_count: 6,
      source: 'referral',
      assigned_to: agent.userId,
      assigned_to_name: 'Test sales_agent',
      departure_id: dep.departure.id,
      departure_code: dep.departure.code,
      person_id: person.id,
      notes: 'Recommandé par un ancien pèlerin',
      status: 'new',
      ready_for_booking: true,
    });
    const lines = await journal(a, 'lead.updated', lead.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].detail.changed.sort()).toEqual(['assigned_to', 'departure_id', 'full_name', 'next_action_at', 'notes', 'pax_count', 'person_id', 'source']);

    // The same values again: nothing to write.
    expect((await a.api.patch(`/leads/${lead.id}`, { pax_count: 6, next_action_at: followUp })).status).toBe(200);
    expect(await journal(a, 'lead.updated', lead.id)).toHaveLength(1);

    const cleared = await a.api.patch(`/leads/${lead.id}`, { departure_id: null, next_action_at: null, pax_count: null });
    expect(cleared.body).toMatchObject({ departure_id: null, departure_code: null, next_action_at: null, pax_count: null });

    for (const body of [{ status: 'won' }, { lost_reason: 'x' }, { pax_count: 0 }, { full_name: null }, { full_name: '' }, { source: 'radio' }, { phone: 'non' }, { next_action_at: '2027-01-01' }]) {
      expect((await a.api.patch(`/leads/${lead.id}`, body)).status, JSON.stringify(body)).toBe(400);
    }
    for (const key of ['person_id', 'departure_id', 'assigned_to', 'branch_id', 'booking_id']) {
      expect((await a.api.patch(`/leads/${lead.id}`, { [key]: randomUUID() })).status, key).toBe(404);
    }
    const gone = await a.api.patch(`/leads/${lead.id}`, { assigned_to: await inactiveUser(a) });
    expect(gone.status).toBe(422);
    expect(gone.body.error.code).toBe('user_inactive');
    expect((await a.api.patch(`/leads/${randomUUID()}`, { pax_count: 2 })).status).toBe(404);

    // A lead is closed (won or lost), never deleted.
    expect((await a.api.del(`/leads/${lead.id}`)).status).toBe(404);
    expect((await a.api.get(`/leads/${lead.id}`)).status).toBe(200);
  });

  it('wins a lead when its booking is attached, and only then', async () => {
    const dep = await makeDeparture(a);
    const { booking } = await makeBooking(a, dep, [{ first_name: 'Client' }]);
    const lead = await createLead(a.api, { next_action_at: inDays(1) });

    const res = await a.api.patch(`/leads/${lead.id}`, { booking_id: booking.id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'won', booking_id: booking.id, booking_ref: booking.ref, person_id: booking.customer_person_id, next_action_at: null, ready_for_booking: false });
    const lines = await journal(a, 'lead.won', lead.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toMatchObject({ from: 'new', to: 'won', booking_id: booking.id });

    // A won lead is finished.
    for (const body of [{ status: 'contacted' }, { status: 'quoted' }, { status: 'lost', lost_reason: 'Annulé' }, { status: 'new' }]) {
      const move = await a.api.post(`/leads/${lead.id}/status`, body);
      expect(move.status, JSON.stringify(body)).toBe(422);
      expect(move.body.error.code).toBe('bad_status');
    }
    expect((await a.api.post(`/leads/${lead.id}/status`, { status: 'won' })).status).toBe(200);
    const convert = await a.api.post(`/leads/${lead.id}/convert`, {});
    expect(convert.status).toBe(422);
    expect(convert.body.error.code).toBe('bad_status');
    expect((await a.api.post(`/leads/${lead.id}/activities`, { kind: 'call', body: 'Confirmation du départ' })).body.lead.status).toBe('won');
    expect((await a.api.get('/leads?status=won')).body.items.map((x: any) => x.id)).toContain(lead.id);

    // The booking was attached by mistake: the lead goes back to where a booking was being prepared.
    const detached = await a.api.patch(`/leads/${lead.id}`, { booking_id: null });
    expect(detached.body).toMatchObject({ status: 'quoted', booking_id: null, booking_ref: null });
    expect((await journal(a, 'lead.status_changed', lead.id)).at(-1).detail).toMatchObject({ from: 'won', to: 'quoted' });

    // A lost lead that books after all is won too, and keeps the person it already had.
    const person = await createPerson(a.api);
    const lost = await createLead(a.api, { person_id: person.id });
    await a.api.post(`/leads/${lost.id}/status`, { status: 'lost', lost_reason: 'Reporté' });
    const revived = await a.api.patch(`/leads/${lost.id}`, { booking_id: booking.id });
    expect(revived.body).toMatchObject({ status: 'won', lost_reason: null, person_id: person.id, booking_id: booking.id });
  });

  describe('branches', () => {
    it('shows and lets edit only the leads of the branches a user works in', async () => {
      const second = await a.tenant((db) => db.insert('branch', { code: uniq('B').slice(0, 10), name: 'Agence Tanger', city: 'Tanger' }));
      const local = await a.userWithRole('sales_agent', { branchId: second.id });
      const dep = await makeDeparture(a);
      const { booking } = await makeBooking(a, dep, [{}]);

      const headOffice = await createLead(a.api, { full_name: 'Client du siège' });
      const shared = await createLead(a.api, { full_name: 'Client sans agence' });
      expect((await a.api.patch(`/leads/${shared.id}`, { branch_id: null })).body.branch_id).toBeNull();

      // Opened by the Tanger agent: filed under Tanger without asking.
      const mine = await createLead(local.api, { full_name: 'Client de Tanger' });
      expect(mine).toMatchObject({ branch_id: second.id, assigned_to: local.userId });

      const seen = (await local.api.get('/leads?limit=200')).body.items.map((x: any) => x.id);
      expect(seen).toContain(mine.id);
      expect(seen).toContain(shared.id);
      expect(seen).not.toContain(headOffice.id);
      expect((await local.api.get('/leads?limit=200')).body.total).toBe(seen.length);

      expect((await local.api.get(`/leads/${headOffice.id}`)).status).toBe(404);
      expect((await local.api.patch(`/leads/${headOffice.id}`, { pax_count: 2 })).status).toBe(404);
      expect((await local.api.post(`/leads/${headOffice.id}/status`, { status: 'contacted' })).status).toBe(404);
      expect((await local.api.get(`/leads/${headOffice.id}/activities`)).status).toBe(404);
      expect((await local.api.post(`/leads/${headOffice.id}/activities`, { kind: 'call' })).status).toBe(404);
      expect((await local.api.post(`/leads/${headOffice.id}/convert`, {})).status).toBe(404);
      expect((await a.api.get(`/leads/${headOffice.id}`)).body).toMatchObject({ status: 'new', pax_count: null, person_id: null });

      // Nor can a lead be filed under, or moved to, a branch one does not work in.
      const filed = await local.api.post('/leads', { full_name: 'Client du siège', phone: mobile(), branch_id: a.branchId });
      expect(filed.status).toBe(403);
      expect((await local.api.patch(`/leads/${mine.id}`, { branch_id: a.branchId })).status).toBe(403);
      // A booking of another branch is out of reach, so it cannot win a lead here.
      expect((await local.api.patch(`/leads/${mine.id}`, { booking_id: booking.id })).status).toBe(404);
      expect((await local.api.get(`/leads/${mine.id}`)).body).toMatchObject({ status: 'new', branch_id: second.id, booking_id: null });

      expect((await local.api.get(`/leads/${shared.id}`)).status).toBe(200);
      expect((await local.api.post(`/leads/${shared.id}/activities`, { kind: 'call' })).status).toBe(200);

      // Whoever works everywhere sees them all, and may file a lead anywhere.
      const all = (await a.api.get('/leads?limit=200')).body.items.map((x: any) => x.id);
      expect(all).toEqual(expect.arrayContaining([headOffice.id, shared.id, mine.id]));
      expect((await createLead(a.api, { branch_id: second.id })).branch_id).toBe(second.id);
    });
  });

  describe('permissions', () => {
    it('lets a sales agent work the leads, a cashier and a viewer only read them, and keeps a guide out', async () => {
      const lead = await createLead(a.api, { full_name: 'Rachida Bennis' });
      const reads = ['/leads', '/leads?due=true', `/leads/${lead.id}`, `/leads/${lead.id}/activities`];
      const writes: Array<(api: Client) => Promise<{ status: number }>> = [
        (api) => api.post('/leads', { full_name: 'Refusé', phone: mobile() }),
        (api) => api.patch(`/leads/${lead.id}`, { pax_count: 3 }),
        (api) => api.post(`/leads/${lead.id}/activities`, { kind: 'call', body: 'Premier appel' }),
        (api) => api.post(`/leads/${lead.id}/status`, { status: 'quoted' }),
        (api) => api.post(`/leads/${lead.id}/convert`, {}),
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
      expect((await anonymous.get('/leads')).status).toBe(401);
      expect((await anonymous.post(`/leads/${lead.id}/convert`, {})).status).toBe(401);

      expect((await a.api.get(`/leads/${lead.id}`)).body).toMatchObject({ status: 'new', pax_count: null, person_id: null, activities: [] });

      const agent = await a.userWithRole('sales_agent');
      for (const url of reads) expect((await agent.api.get(url)).status, `sales_agent GET ${url}`).toBe(200);
      for (const [i, write] of writes.entries()) expect((await write(agent.api)).status, `sales_agent write ${i}`).toBe(200);
      expect((await a.api.get(`/leads/${lead.id}`)).body).toMatchObject({ status: 'quoted', pax_count: 3, ready_for_booking: true });
    });
  });

  describe('tenant isolation', () => {
    it('keeps the leads of one agency out of reach of another', async () => {
      const b = await makeAgency({ tradeName: 'Autre Agence' });
      const person = await createPerson(a.api);
      const dep = await makeDeparture(a);
      const lead = await createLead(a.api, { full_name: uniq('Confidentiel ') });
      await a.api.post(`/leads/${lead.id}/activities`, { kind: 'note', body: 'Ne pas divulguer' });

      expect((await b.api.get(`/leads/${lead.id}`)).status).toBe(404);
      expect((await b.api.patch(`/leads/${lead.id}`, { pax_count: 9 })).status).toBe(404);
      expect((await b.api.post(`/leads/${lead.id}/status`, { status: 'lost', lost_reason: 'x' })).status).toBe(404);
      expect((await b.api.get(`/leads/${lead.id}/activities`)).status).toBe(404);
      expect((await b.api.post(`/leads/${lead.id}/activities`, { kind: 'call' })).status).toBe(404);
      expect((await b.api.post(`/leads/${lead.id}/convert`, {})).status).toBe(404);
      expect((await b.api.get('/leads?q=Confidentiel')).body).toEqual({ items: [], total: 0 });

      // Nothing of the other agency can be named in a lead here.
      const phone = mobile();
      expect((await b.api.post('/leads', { person_id: person.id })).status).toBe(404);
      expect((await b.api.post('/leads', { full_name: 'Curieux', phone, departure_id: dep.departure.id })).status).toBe(404);
      expect((await b.api.post('/leads', { full_name: 'Curieux', phone, assigned_to: a.ownerId })).status).toBe(404);
      expect((await b.api.post('/leads', { full_name: 'Curieux', phone, branch_id: a.branchId })).status).toBe(404);
      const own = await createLead(b.api, { full_name: 'Client Voisin' });
      expect((await b.api.post(`/leads/${own.id}/convert`, { person_id: person.id })).status).toBe(404);

      expect((await a.api.get(`/leads/${lead.id}`)).body).toMatchObject({ status: 'new', pax_count: null });
    });
  });
});
