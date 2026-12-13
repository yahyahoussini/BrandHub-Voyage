// Partners and commission rules: who can write them, what is refused, what a seller without commission rights sees.
import { beforeAll, describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeDeparture, makePerson, type TestAgency, type TestDeparture } from './helpers';
import { auditActions, makeSupplier, refusal } from './finance.fixtures';

let a: TestAgency;
let dep: TestDeparture;

beforeAll(async () => {
  a = await makeAgency();
  dep = await makeDeparture(a);
});

describe('partners', () => {
  it('creates a mandoub with a default rate, linked to a person, and lists it', async () => {
    const person = await makePerson(a, { first_name: 'Brahim', last_name: 'Ouazzani' });
    const res = await a.api.post('/partners', { kind: 'mandoub', name: 'Hajj Brahim Ouazzani', person_id: person.id, phone: '0661000001', city: 'Fès', default_rate_bp: 500 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ kind: 'mandoub', name: 'Hajj Brahim Ouazzani', default_rate_bp: 500, default_fixed_minor: null, is_active: true, person_name: 'Brahim Ouazzani' });
    expect(await auditActions(a, res.body.id)).toEqual(['partner.created']);

    const list = await a.api.get('/partners?q=ouazzani&kind=mandoub&active=true');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(res.body.id);
    expect((await a.api.get(`/partners/${res.body.id}`)).body.city).toBe('Fès');
  });

  it('refuses a rate and a fixed amount together, unknown links, bad kinds and a second active partner of the same name', async () => {
    expect(refusal(await a.api.post('/partners', { kind: 'referrer', name: 'Double', default_rate_bp: 300, default_fixed_minor: 10_000 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/partners', { kind: 'broker', name: 'Mauvais genre' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/partners', { kind: 'referrer', name: 'Sans personne', person_id: '00000000-0000-4000-8000-000000000001' }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post('/partners', { kind: 'referrer', name: 'Champ inconnu', rate: 5 }))).toEqual([400, 'validation']);

    const first = await a.api.post('/partners', { kind: 'reseller_agency', name: 'Agence Atlas Voyages' });
    expect(first.status).toBe(200);
    expect(refusal(await a.api.post('/partners', { kind: 'reseller_agency', name: 'agence atlas voyages' }))).toEqual([422, 'duplicate_partner']);
    // The same name is free again for another kind, or once the first one is archived.
    expect((await a.api.post('/partners', { kind: 'corporate', name: 'Agence Atlas Voyages' })).status).toBe(200);
  });

  it('edits, archives and restores; only real changes are written to the journal', async () => {
    const partner = (await a.api.post('/partners', { kind: 'referrer', name: 'Si Mohamed Tazi', default_fixed_minor: 20_000 })).body;
    const same = await a.api.patch(`/partners/${partner.id}`, { name: 'Si Mohamed Tazi' });
    expect(same.status).toBe(200);
    expect(await auditActions(a, partner.id)).toEqual(['partner.created']);

    expect(refusal(await a.api.patch(`/partners/${partner.id}`, { default_rate_bp: 400 }))).toEqual([400, 'validation']);
    const edited = await a.api.patch(`/partners/${partner.id}`, { default_rate_bp: 400, default_fixed_minor: null, city: 'Meknès' });
    expect(edited.body).toMatchObject({ default_rate_bp: 400, default_fixed_minor: null, city: 'Meknès' });

    const archived = await a.api.post(`/partners/${partner.id}/archive`);
    expect(archived.body.is_active).toBe(false);
    expect((await a.api.post(`/partners/${partner.id}/archive`)).body.is_active).toBe(false);
    expect((await a.api.get('/partners?active=false')).body.items.map((p: any) => p.id)).toContain(partner.id);
    expect((await a.api.get('/partners?active=true')).body.items.map((p: any) => p.id)).not.toContain(partner.id);

    // While archived its name may be taken; restoring it is then refused.
    const twin = (await a.api.post('/partners', { kind: 'referrer', name: 'Si Mohamed Tazi' })).body;
    expect(refusal(await a.api.post(`/partners/${partner.id}/restore`))).toEqual([422, 'duplicate_partner']);
    await a.api.post(`/partners/${twin.id}/archive`);
    expect((await a.api.post(`/partners/${partner.id}/restore`)).body.is_active).toBe(true);
    expect(await auditActions(a, partner.id)).toEqual(['partner.created', 'partner.updated', 'partner.archived', 'partner.restored']);
  });

  it('delete removes a partner nothing refers to, and archives one who brought a file', async () => {
    const unused = (await a.api.post('/partners', { kind: 'referrer', name: 'Jamais utilisé' })).body;
    expect((await a.api.del(`/partners/${unused.id}`)).body).toEqual({ ok: true, deleted: true, archived: false });
    expect(refusal(await a.api.get(`/partners/${unused.id}`))).toEqual([404, 'not_found']);

    const used = (await a.api.post('/partners', { kind: 'mandoub', name: 'Hajja Khadija Bennis' })).body;
    await makeBooking(a, dep, [{}], { partner_id: used.id });
    expect((await a.api.del(`/partners/${used.id}`)).body).toEqual({ ok: true, deleted: false, archived: true });
    expect((await a.api.get(`/partners/${used.id}`)).body.is_active).toBe(false);
  });

  it('a seller picks partners without seeing what they earn; writing needs commissions.manage', async () => {
    const partner = (await a.api.post('/partners', { kind: 'mandoub', name: 'Hajj Omar Sebti', default_rate_bp: 600, notes: 'Paie toujours en retard' })).body;
    const seller = await a.userWithRole('sales_agent');
    const seen = await seller.api.get(`/partners/${partner.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.name).toBe('Hajj Omar Sebti');
    expect(seen.body).not.toHaveProperty('default_rate_bp');
    expect(seen.body).not.toHaveProperty('notes');
    const listed = (await seller.api.get('/partners?q=sebti')).body.items[0];
    expect(listed).not.toHaveProperty('default_rate_bp');

    expect(refusal(await seller.api.post('/partners', { kind: 'referrer', name: 'Interdit' }))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.patch(`/partners/${partner.id}`, { city: 'Rabat' }))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.post(`/partners/${partner.id}/archive`))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.del(`/partners/${partner.id}`))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.get(`/partners/${partner.id}/statement`))).toEqual([403, 'forbidden']);

    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get(`/partners/${partner.id}`)).body.default_rate_bp).toBe(600);
    expect(refusal(await viewer.api.post('/partners', { kind: 'referrer', name: 'Interdit aussi' }))).toEqual([403, 'forbidden']);
    const accountant = await a.userWithRole('accountant');
    expect((await accountant.api.patch(`/partners/${partner.id}`, { city: 'Rabat' })).body.city).toBe('Rabat');
  });
});

describe('commission rules', () => {
  it('creates, reads, filters, edits and deletes a rule', async () => {
    const partner = (await a.api.post('/partners', { kind: 'mandoub', name: 'Hajj Driss Lahlou' })).body;
    const created = await a.api.post('/commission-rules', { name: 'Omra — mandoub Lahlou 5 %', partner_id: partner.id, booking_kind: 'umrah', basis: 'percent_of_sale', rate_bp: 500, priority: 5, valid_from: '2026-01-01' });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ direction: 'payable', partner_id: partner.id, partner_name: 'Hajj Driss Lahlou', booking_kind: 'umrah', basis: 'percent_of_sale', rate_bp: 500, fixed_minor: null, priority: 5, valid_from: '2026-01-01', valid_to: null, is_active: true });

    const list = await a.api.get(`/commission-rules?partner_id=${partner.id}&active=true&q=lahlou`);
    expect(list.body.total).toBe(1);
    expect((await a.api.get(`/commission-rules/${created.body.id}`)).body.name).toBe('Omra — mandoub Lahlou 5 %');

    // Switching to a fixed basis drops the rate: a rule keeps the one value its basis uses.
    const fixed = await a.api.patch(`/commission-rules/${created.body.id}`, { basis: 'fixed_per_pax', fixed_minor: 25_000 });
    expect(fixed.body).toMatchObject({ basis: 'fixed_per_pax', fixed_minor: 25_000, rate_bp: null });
    expect(refusal(await a.api.patch(`/commission-rules/${created.body.id}`, { basis: 'percent_of_margin' }))).toEqual([422, 'rule_basis']);

    expect((await a.api.del(`/commission-rules/${created.body.id}`)).body).toEqual({ ok: true, deleted: true, deactivated: false });
    expect(refusal(await a.api.get(`/commission-rules/${created.body.id}`))).toEqual([404, 'not_found']);
    expect(await auditActions(a, created.body.id)).toEqual(['commission_rule.created', 'commission_rule.updated', 'commission_rule.deleted']);
  });

  it('refuses rules that contradict themselves', async () => {
    const partner = (await a.api.post('/partners', { kind: 'referrer', name: 'Lalla Zineb Chraibi' })).body;
    const supplier = await makeSupplier(a, { kind: 'airline', name: 'Compagnie Test Air' });
    const base = { name: 'Règle test', basis: 'percent_of_sale', rate_bp: 300 };

    expect(refusal(await a.api.post('/commission-rules', { ...base, supplier_id: supplier.id }))).toEqual([422, 'rule_earner']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, partner_id: partner.id, user_id: a.ownerId }))).toEqual([422, 'rule_earner']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, direction: 'receivable' }))).toEqual([422, 'rule_earner']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, direction: 'receivable', supplier_id: supplier.id, partner_id: partner.id }))).toEqual([422, 'rule_earner']);
    expect(refusal(await a.api.post('/commission-rules', { name: 'Sans taux', basis: 'percent_of_margin' }))).toEqual([422, 'rule_basis']);
    expect(refusal(await a.api.post('/commission-rules', { name: 'Sans montant', basis: 'fixed_per_booking', rate_bp: 300 }))).toEqual([422, 'rule_basis']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, valid_from: '2026-06-01', valid_to: '2026-05-31' }))).toEqual([422, 'rule_validity']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, departure_id: dep.departure.id, booking_kind: 'organised_tour' }))).toEqual([422, 'rule_scope']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, rate_bp: 10_001 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, line_kind: 'penalty' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, valid_from: '2026-02-30' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-rules', { ...base, partner_id: '00000000-0000-4000-8000-000000000002' }))).toEqual([404, 'not_found']);

    const receivable = await a.api.post('/commission-rules', { ...base, name: 'Commission compagnie 7 %', direction: 'receivable', supplier_id: supplier.id, line_kind: 'flight', rate_bp: 700 });
    expect(receivable.body).toMatchObject({ direction: 'receivable', supplier_id: supplier.id, supplier_name: 'Compagnie Test Air', line_kind: 'flight' });
    const scoped = await a.api.post('/commission-rules', { ...base, name: 'Départ précis', departure_id: dep.departure.id, booking_kind: 'umrah' });
    expect(scoped.body).toMatchObject({ departure_id: dep.departure.id, departure_code: dep.departure.code });
  });

  it('permissions: reading needs a commissions right, writing commissions.manage', async () => {
    const rule = (await a.api.post('/commission-rules', { name: 'Toute vente partenaire 3 %', basis: 'percent_of_sale', rate_bp: 300 })).body;
    const seller = await a.userWithRole('sales_agent');
    expect(refusal(await seller.api.get('/commission-rules'))).toEqual([403, 'forbidden']);
    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get('/commission-rules')).status).toBe(200);
    expect(refusal(await viewer.api.post('/commission-rules', { name: 'Non', basis: 'percent_of_sale', rate_bp: 100 }))).toEqual([403, 'forbidden']);
    expect(refusal(await viewer.api.patch(`/commission-rules/${rule.id}`, { priority: 3 }))).toEqual([403, 'forbidden']);
    expect(refusal(await viewer.api.del(`/commission-rules/${rule.id}`))).toEqual([403, 'forbidden']);
    const accountant = await a.userWithRole('accountant');
    expect((await accountant.api.patch(`/commission-rules/${rule.id}`, { priority: 3 })).body.priority).toBe(3);
  });

  it('another agency sees neither the partners nor the rules', async () => {
    const partner = (await a.api.post('/partners', { kind: 'mandoub', name: 'Hajj Isolé' })).body;
    const rule = (await a.api.post('/commission-rules', { name: 'Règle isolée', partner_id: partner.id, basis: 'percent_of_sale', rate_bp: 200 })).body;
    const other = await makeAgency();
    expect(refusal(await other.api.get(`/partners/${partner.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.patch(`/partners/${partner.id}`, { city: 'Oujda' }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.get(`/commission-rules/${rule.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.del(`/commission-rules/${rule.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post('/commission-rules', { name: 'Vol de partenaire', partner_id: partner.id, basis: 'percent_of_sale', rate_bp: 200 }))).toEqual([404, 'not_found']);
    expect((await other.api.get('/partners')).body.total).toBe(0);
    expect((await other.api.get('/commission-rules')).body.total).toBe(0);
  });
});
