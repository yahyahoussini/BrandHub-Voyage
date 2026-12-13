import { describe, expect, it } from 'vitest';
import { makeAgency, makeDeparture, type TestAgency, uniq } from './helpers';

async function makeSupplier(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/suppliers', { kind: 'hotel', name: `Fournisseur ${uniq()}`, ...over });
  expect(res.status).toBe(200);
  return res.body;
}

async function auditActions(a: TestAgency, entityId: string): Promise<string[]> {
  const rows = await a.tenant((db) => db.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [entityId]));
  return rows.map((r) => r.action as string);
}

describe('suppliers', () => {
  it('creates, reads, lists with filters and updates without touching other fields', async () => {
    const a = await makeAgency();
    const created = await a.api.post('/suppliers', {
      kind: 'saudi_umrah_company', name: 'Dar Al Manasik', country: 'sa', city: 'Makkah', email: 'Contact@Manasik.example', phone: '', iata_code: 'sv',
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ kind: 'saudi_umrah_company', country: 'SA', email: 'contact@manasik.example', phone: null, iata_code: 'SV', default_currency: 'MAD', is_active: true });
    await makeSupplier(a, { kind: 'airline', name: 'Atlas Air Test' });
    const archived = await makeSupplier(a, { kind: 'airline', name: 'Ancienne Compagnie' });
    expect((await a.api.post(`/suppliers/${archived.id}/archive`)).body.is_active).toBe(false);

    const all = await a.api.get('/suppliers');
    expect(all.body.total).toBe(3);
    expect(all.body.items.map((s: any) => s.name)).toEqual(['Ancienne Compagnie', 'Atlas Air Test', 'Dar Al Manasik']);
    expect((await a.api.get('/suppliers?kind=airline')).body.total).toBe(2);
    expect((await a.api.get('/suppliers?kind=airline&active=true')).body.items.map((s: any) => s.name)).toEqual(['Atlas Air Test']);
    expect((await a.api.get('/suppliers?active=false')).body.items.map((s: any) => s.name)).toEqual(['Ancienne Compagnie']);
    expect((await a.api.get('/suppliers?q=manasik')).body.items).toHaveLength(1);
    // A wildcard typed by the user is searched as text, not as a pattern.
    expect((await a.api.get('/suppliers?q=%25')).body.total).toBe(0);
    expect((await a.api.get('/suppliers?limit=1&offset=1')).body.items.map((s: any) => s.name)).toEqual(['Atlas Air Test']);

    const patched = await a.api.patch(`/suppliers/${created.body.id}`, { contact_name: 'Youssef El Amrani' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ contact_name: 'Youssef El Amrani', country: 'SA', city: 'Makkah', default_currency: 'MAD', kind: 'saudi_umrah_company' });

    expect((await a.api.post(`/suppliers/${archived.id}/restore`)).body.is_active).toBe(true);
    expect(await auditActions(a, archived.id)).toEqual(['supplier.created', 'supplier.archived', 'supplier.restored']);
    expect(await auditActions(a, created.body.id)).toEqual(['supplier.created', 'supplier.updated']);
  });

  it('refuses invalid input', async () => {
    const a = await makeAgency();
    expect((await a.api.post('/suppliers', { kind: 'spaceline', name: 'X' })).status).toBe(400);
    expect((await a.api.post('/suppliers', { kind: 'hotel', name: '  ' })).status).toBe(400);
    expect((await a.api.post('/suppliers', { kind: 'hotel', name: 'X', email: 'not-an-email' })).status).toBe(400);
    const unknownField = await a.api.post('/suppliers', { kind: 'hotel', name: 'X', is_active: false });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe('validation');
    expect((await a.api.get('/suppliers/not-a-uuid')).status).toBe(400);
  });

  it('deletes a supplier nothing points at and archives one that is referenced', async () => {
    const a = await makeAgency();
    const free = await makeSupplier(a);
    const del = await a.api.del(`/suppliers/${free.id}`);
    expect(del.body).toEqual({ ok: true, deleted: true, archived: false });
    expect((await a.api.get(`/suppliers/${free.id}`)).status).toBe(404);
    expect(await auditActions(a, free.id)).toEqual(['supplier.created', 'supplier.deleted']);

    const used = await makeSupplier(a);
    const hotel = await a.api.post('/hotels', { name: 'Hôtel Lié', city: 'Makkah', supplier_id: used.id });
    expect(hotel.status).toBe(200);
    const kept = await a.api.del(`/suppliers/${used.id}`);
    expect(kept.body).toEqual({ ok: true, deleted: false, archived: true });
    expect((await a.api.get(`/suppliers/${used.id}`)).body.is_active).toBe(false);
    // The hotel still points at it.
    expect((await a.api.get(`/hotels/${hotel.body.id}`)).body.supplier_name).toBe(used.name);

    // A supplier's quality reviews would vanish with it: it is kept too.
    const reviewed = await makeSupplier(a);
    await a.tenant((db) => db.insert('supplier_review', { supplier_id: reviewed.id, rating: 4, comment: 'Ponctuel' }));
    expect((await a.api.del(`/suppliers/${reviewed.id}`)).body).toEqual({ ok: true, deleted: false, archived: true });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM supplier_review WHERE supplier_id = $1', [reviewed.id]))).toBe(1);
  });

  it('keeps a Saudi Umrah company of that kind while Nusuk contracts exist', async () => {
    const a = await makeAgency();
    const saudi = await makeSupplier(a, { kind: 'saudi_umrah_company' });
    expect((await a.api.patch(`/suppliers/${saudi.id}`, { kind: 'dmc' })).status).toBe(200);
    expect((await a.api.patch(`/suppliers/${saudi.id}`, { kind: 'saudi_umrah_company' })).status).toBe(200);
    expect((await a.api.post('/supplier-contracts', { supplier_id: saudi.id, kind: 'nusuk_agent', season_label: '1448' })).status).toBe(200);
    const res = await a.api.patch(`/suppliers/${saudi.id}`, { kind: 'dmc' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('kind_in_use');
  });
});

describe('supplier contracts', () => {
  it('records a Nusuk contract and finds the one valid on a date', async () => {
    const a = await makeAgency();
    const saudi = await makeSupplier(a, { kind: 'saudi_umrah_company', name: 'Rawafed Test' });
    const current = await a.api.post('/supplier-contracts', {
      supplier_id: saudi.id, kind: 'nusuk_agent', reference: 'NUSUK-1448', season_label: '1448', starts_on: '2026-07-01', ends_on: '2027-05-31', status: 'active',
      total_minor: 5000000, deposit_minor: 1000000, currency: 'SAR',
    });
    expect(current.status).toBe(200);
    expect(current.body).toMatchObject({ supplier_name: 'Rawafed Test', supplier_kind: 'saudi_umrah_company', status: 'active', currency: 'SAR', starts_on: '2026-07-01', ends_on: '2027-05-31' });
    expect(typeof current.body.is_valid_today).toBe('boolean');
    const draft = await a.api.post('/supplier-contracts', { supplier_id: saudi.id, kind: 'nusuk_agent', season_label: '1449', starts_on: '2027-07-01', ends_on: '2028-05-31' });
    expect(draft.body.status).toBe('draft');
    expect(draft.body.currency).toBe('MAD');
    const hotelSupplier = await makeSupplier(a);
    const allotment = await a.api.post('/supplier-contracts', { supplier_id: hotelSupplier.id, kind: 'hotel_allotment', status: 'active' });
    expect(allotment.status).toBe(200);

    const pick = await a.api.get('/supplier-contracts?kind=nusuk_agent&valid_on=2027-02-10');
    expect(pick.body.total).toBe(1);
    expect(pick.body.items[0].id).toBe(current.body.id);
    // Outside its dates, or still a draft: not offered.
    expect((await a.api.get('/supplier-contracts?kind=nusuk_agent&valid_on=2026-06-30')).body.total).toBe(0);
    expect((await a.api.get('/supplier-contracts?kind=nusuk_agent&valid_on=2027-08-01')).body.total).toBe(0);
    // A contract without dates is open-ended.
    expect((await a.api.get('/supplier-contracts?valid_on=2027-02-10')).body.total).toBe(2);
    expect((await a.api.get(`/supplier-contracts?supplier_id=${saudi.id}`)).body.total).toBe(2);
    expect((await a.api.get('/supplier-contracts?status=draft')).body.items.map((c: any) => c.id)).toEqual([draft.body.id]);
    expect((await a.api.get('/supplier-contracts?q=rawafed')).body.total).toBe(2);
    expect((await a.api.get('/supplier-contracts?valid_on=2027-02-30')).status).toBe(400);

    const detail = await a.api.get(`/suppliers/${saudi.id}`);
    expect(detail.body.contracts.map((c: any) => c.season_label)).toEqual(['1449', '1448']);
    expect((await a.api.get(`/supplier-contracts/${current.body.id}`)).body.reference).toBe('NUSUK-1448');
  });

  it('says no with a code for each broken rule', async () => {
    const a = await makeAgency();
    const saudi = await makeSupplier(a, { kind: 'saudi_umrah_company' });
    const hotelSupplier = await makeSupplier(a);
    const code = async (body: Record<string, unknown>) => {
      const res = await a.api.post('/supplier-contracts', body);
      return [res.status, res.body.error?.code];
    };
    expect(await code({ supplier_id: hotelSupplier.id, kind: 'nusuk_agent' })).toEqual([422, 'nusuk_needs_saudi_company']);
    expect(await code({ supplier_id: saudi.id, kind: 'nusuk_agent', status: 'active', starts_on: '2026-07-01' })).toEqual([422, 'nusuk_needs_dates']);
    expect(await code({ supplier_id: saudi.id, kind: 'general', starts_on: '2027-05-01', ends_on: '2027-04-30' })).toEqual([422, 'bad_dates']);
    expect(await code({ supplier_id: saudi.id, kind: 'general', total_minor: 1000, deposit_minor: 1001 })).toEqual([422, 'deposit_over_total']);
    expect(await code({ supplier_id: '7f1c2a50-0000-4000-8000-000000000001', kind: 'general' })).toEqual([404, 'not_found']);
    expect(await code({ supplier_id: saudi.id, kind: 'general', attachment_id: '7f1c2a50-0000-4000-8000-000000000002' })).toEqual([404, 'not_found']);
    await a.api.post(`/suppliers/${hotelSupplier.id}/archive`);
    expect(await code({ supplier_id: hotelSupplier.id, kind: 'general' })).toEqual([422, 'supplier_archived']);
  });

  it('enforces the status path and checks the whole contract on update', async () => {
    const a = await makeAgency();
    const saudi = await makeSupplier(a, { kind: 'saudi_umrah_company' });
    const c = (await a.api.post('/supplier-contracts', { supplier_id: saudi.id, kind: 'nusuk_agent', reference: 'N-1' })).body;
    // Activating needs the dates.
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'active' })).body.error.code).toBe('nusuk_needs_dates');
    const active = await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'active', starts_on: '2026-07-01', ends_on: '2027-05-31' });
    expect(active.status).toBe(200);
    expect(active.body).toMatchObject({ status: 'active', reference: 'N-1', kind: 'nusuk_agent' });
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { ends_on: '2026-06-01' })).body.error.code).toBe('bad_dates');
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { ends_on: null })).body.error.code).toBe('nusuk_needs_dates');
    const back = await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'draft' });
    expect(back.status).toBe(422);
    expect(back.body.error).toMatchObject({ code: 'bad_status', details: { from: 'active', to: 'draft' } });
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'expired' })).body.status).toBe('expired');
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'active', ends_on: '2027-06-30' })).body.status).toBe('active');
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'terminated' })).body.status).toBe('terminated');
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { status: 'active' })).body.error.code).toBe('bad_status');
    // The supplier of a contract cannot be swapped.
    expect((await a.api.patch(`/supplier-contracts/${c.id}`, { supplier_id: saudi.id })).status).toBe(400);
    const audit = await a.tenant((db) => db.query(`SELECT action, detail FROM audit_log WHERE entity_id = $1 AND detail ? 'to' ORDER BY id`, [c.id]));
    expect(audit.map((r) => r.detail.to)).toEqual(['active', 'expired', 'active', 'terminated']);
  });

  it('deletes a contract only while nothing uses it', async () => {
    const a = await makeAgency();
    const saudi = await makeSupplier(a, { kind: 'saudi_umrah_company' });
    const used = (await a.api.post('/supplier-contracts', { supplier_id: saudi.id, kind: 'nusuk_agent' })).body;
    const spare = (await a.api.post('/supplier-contracts', { supplier_id: saudi.id, kind: 'general' })).body;
    await makeDeparture(a, { saudi_company_id: saudi.id, nusuk_contract_id: used.id });

    const refused = await a.api.del(`/supplier-contracts/${used.id}`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('contract_in_use');
    expect((await a.api.get(`/supplier-contracts/${used.id}`)).status).toBe(200);
    expect((await a.api.patch(`/supplier-contracts/${used.id}`, { kind: 'general' })).body.error.code).toBe('contract_in_use');

    expect((await a.api.del(`/supplier-contracts/${spare.id}`)).body).toEqual({ ok: true });
    expect((await a.api.get(`/supplier-contracts/${spare.id}`)).status).toBe(404);
    // The supplier itself still has a contract: it is archived, not deleted.
    expect((await a.api.del(`/suppliers/${saudi.id}`)).body).toEqual({ ok: true, deleted: false, archived: true });
  });
});

describe('hotels', () => {
  it('creates, filters by city and distance, lists cities and archives', async () => {
    const a = await makeAgency();
    const supplier = await makeSupplier(a, { name: 'Groupe Hôtelier Test' });
    const near = await a.api.post('/hotels', { name: 'Hôtel Ajyad Test', city: 'Makkah', stars: 5, distance_m: 150, distance_label: '2 min à pied', supplier_id: supplier.id, map_url: 'https://maps.example.test/ajyad' });
    expect(near.status).toBe(200);
    expect(near.body).toMatchObject({ country: 'SA', stars: 5, distance_m: 150, supplier_name: 'Groupe Hôtelier Test', is_active: true });
    const far = (await a.api.post('/hotels', { name: 'Hôtel Aziziya Test', city: 'Makkah', stars: 3, distance_m: 4200 })).body;
    await a.api.post('/hotels', { name: 'Hôtel Markazia Test', city: 'Madinah', distance_m: 300 });
    await a.api.post('/hotels', { name: 'Riad Test', city: 'Marrakech', country: 'ma' });

    expect((await a.api.get('/hotels')).body.items.map((h: any) => h.city)).toEqual(['Madinah', 'Makkah', 'Makkah', 'Marrakech']);
    expect((await a.api.get('/hotels?city=makkah')).body.total).toBe(2);
    expect((await a.api.get('/hotels?city=Makkah&max_distance_m=500')).body.items.map((h: any) => h.name)).toEqual(['Hôtel Ajyad Test']);
    expect((await a.api.get('/hotels?country=MA')).body.items.map((h: any) => h.name)).toEqual(['Riad Test']);
    expect((await a.api.get(`/hotels?supplier_id=${supplier.id}`)).body.total).toBe(1);
    expect((await a.api.get('/hotels?q=aziz')).body.total).toBe(1);

    const patched = await a.api.patch(`/hotels/${far.id}`, { distance_m: 3900, notes: '' });
    expect(patched.body).toMatchObject({ distance_m: 3900, stars: 3, country: 'SA', city: 'Makkah', notes: null });

    expect((await a.api.post(`/hotels/${far.id}/archive`)).body.is_active).toBe(false);
    expect((await a.api.get('/hotels?city=Makkah&active=true')).body.total).toBe(1);
    expect((await a.api.get('/hotels/cities')).body.items).toEqual([
      { city: 'Madinah', country: 'SA', hotels: 1 },
      { city: 'Makkah', country: 'SA', hotels: 1 },
      { city: 'Marrakech', country: 'MA', hotels: 1 },
    ]);
    expect((await a.api.post(`/hotels/${far.id}/restore`)).body.is_active).toBe(true);
    expect(await auditActions(a, far.id)).toEqual(['hotel.created', 'hotel.updated', 'hotel.archived', 'hotel.restored']);
  });

  it('refuses invalid input and archives instead of deleting a hotel a departure sleeps in', async () => {
    const a = await makeAgency();
    expect((await a.api.post('/hotels', { name: 'X', city: 'Makkah', stars: 6 })).status).toBe(400);
    expect((await a.api.post('/hotels', { name: 'X', city: 'Makkah', distance_m: -1 })).status).toBe(400);
    expect((await a.api.post('/hotels', { name: 'X', city: 'Makkah', map_url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await a.api.post('/hotels', { name: 'X' })).status).toBe(400);

    const dep = await makeDeparture(a);
    const kept = await a.api.del(`/hotels/${dep.hotelMakkah.id}`);
    expect(kept.body).toEqual({ ok: true, deleted: false, archived: true });
    expect((await a.api.get(`/hotels/${dep.hotelMakkah.id}`)).body.is_active).toBe(false);

    const free = (await a.api.post('/hotels', { name: 'Hôtel Libre', city: 'Jeddah' })).body;
    expect((await a.api.del(`/hotels/${free.id}`)).body).toEqual({ ok: true, deleted: true, archived: false });
    expect((await a.api.get(`/hotels/${free.id}`)).status).toBe(404);
  });
});

describe('services', () => {
  it('keeps the price list with defaults, VAT rules and unique codes', async () => {
    const a = await makeAgency();
    const visa = await a.api.post('/services', { kind: 'visa', code: 'visa-omra', name: 'Visa Omra', default_price_minor: 180000, default_cost_minor: 150000 });
    expect(visa.status).toBe(200);
    expect(visa.body).toMatchObject({ code: 'VISA-OMRA', currency: 'MAD', vat_regime: 'margin', vat_rate_bp: 2000, default_price_minor: 180000, default_cost_minor: 150000, is_active: true });
    const insurance = await a.api.post('/services', { kind: 'insurance', name: 'Assurance voyage', vat_regime: 'exempt', default_price_minor: 25000 });
    expect(insurance.body).toMatchObject({ vat_regime: 'exempt', vat_rate_bp: 0, code: null });
    const fee = await a.api.post('/services', { kind: 'fee', code: 'FRAIS', name: 'Frais de billetterie', vat_regime: 'standard', vat_rate_bp: 1000 });
    expect(fee.body.vat_rate_bp).toBe(1000);

    const rate = await a.api.post('/services', { kind: 'insurance', name: 'Y', vat_regime: 'out_of_scope', vat_rate_bp: 2000 });
    expect(rate.status).toBe(422);
    expect(rate.body.error.code).toBe('vat_rate_not_allowed');
    const dup = await a.api.post('/services', { kind: 'visa', code: 'VISA-omra', name: 'Autre visa' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate');
    expect((await a.api.patch(`/services/${fee.body.id}`, { code: 'visa-omra' })).status).toBe(409);
    expect((await a.api.post('/services', { kind: 'visa', name: 'X', default_price_minor: 10.5 })).status).toBe(400);
    expect((await a.api.post('/services', { kind: 'visa', name: 'X', code: 'two words' })).status).toBe(400);

    // Changing the regime carries the rate with it; other fields stay.
    const exempted = await a.api.patch(`/services/${visa.body.id}`, { vat_regime: 'exempt' });
    expect(exempted.body).toMatchObject({ vat_regime: 'exempt', vat_rate_bp: 0, code: 'VISA-OMRA', default_price_minor: 180000 });
    expect((await a.api.patch(`/services/${visa.body.id}`, { vat_rate_bp: 700 })).body.error.code).toBe('vat_rate_not_allowed');
    const taxed = await a.api.patch(`/services/${visa.body.id}`, { vat_regime: 'standard' });
    expect(taxed.body).toMatchObject({ vat_regime: 'standard', vat_rate_bp: 2000 });
    expect((await a.api.patch(`/services/${visa.body.id}`, { default_price_minor: 190000, code: 'VISA-OMRA' })).body).toMatchObject({ default_price_minor: 190000, vat_rate_bp: 2000 });

    expect((await a.api.get('/services')).body.items.map((s: any) => s.name)).toEqual(['Frais de billetterie', 'Assurance voyage', 'Visa Omra']);
    expect((await a.api.get('/services?kind=visa')).body.total).toBe(1);
    expect((await a.api.get('/services?q=frais')).body.total).toBe(1);
    expect((await a.api.post(`/services/${fee.body.id}/archive`)).body.is_active).toBe(false);
    expect((await a.api.get('/services?active=true')).body.total).toBe(2);
    expect((await a.api.post(`/services/${fee.body.id}/restore`)).body.is_active).toBe(true);
    expect((await a.api.get(`/services/${fee.body.id}`)).body.code).toBe('FRAIS');
    expect(await auditActions(a, fee.body.id)).toEqual(['service.created', 'service.archived', 'service.restored']);
  });

  it('archives a service that a departure extra was built from and deletes an unused one', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const used = (await a.api.post('/services', { kind: 'excursion', name: 'Ziyara Taïf', default_price_minor: 40000 })).body;
    await a.tenant((db) => db.insert('departure_extra', { departure_id: dep.departure.id, service_catalog_id: used.id, name: used.name, price_minor: 40000 }));
    expect((await a.api.del(`/services/${used.id}`)).body).toEqual({ ok: true, deleted: false, archived: true });
    expect((await a.api.get(`/services/${used.id}`)).body.is_active).toBe(false);
    const unused = (await a.api.post('/services', { kind: 'transfer', name: 'Transfert aéroport' })).body;
    expect((await a.api.del(`/services/${unused.id}`)).body).toEqual({ ok: true, deleted: true, archived: false });
  });
});

describe('catalogue permissions and isolation', () => {
  it('lets a sales agent read but not write, and a cashier neither', async () => {
    const a = await makeAgency();
    const supplier = await makeSupplier(a);
    const hotel = (await a.api.post('/hotels', { name: 'Hôtel Droits', city: 'Makkah' })).body;
    const service = (await a.api.post('/services', { kind: 'visa', name: 'Visa' })).body;
    const contract = (await a.api.post('/supplier-contracts', { supplier_id: supplier.id, kind: 'general' })).body;

    const agent = await a.userWithRole('sales_agent');
    for (const url of ['/suppliers', `/suppliers/${supplier.id}`, '/supplier-contracts', `/supplier-contracts/${contract.id}`, '/hotels', '/hotels/cities', `/hotels/${hotel.id}`, '/services', `/services/${service.id}`]) {
      expect((await agent.api.get(url)).status, url).toBe(200);
    }
    const writes: Array<[string, () => Promise<{ status: number }>]> = [
      ['POST /suppliers', () => agent.api.post('/suppliers', { kind: 'hotel', name: 'X' })],
      ['PATCH /suppliers', () => agent.api.patch(`/suppliers/${supplier.id}`, { name: 'X' })],
      ['archive supplier', () => agent.api.post(`/suppliers/${supplier.id}/archive`)],
      ['restore supplier', () => agent.api.post(`/suppliers/${supplier.id}/restore`)],
      ['DELETE /suppliers', () => agent.api.del(`/suppliers/${supplier.id}`)],
      ['POST /supplier-contracts', () => agent.api.post('/supplier-contracts', { supplier_id: supplier.id, kind: 'general' })],
      ['PATCH /supplier-contracts', () => agent.api.patch(`/supplier-contracts/${contract.id}`, { reference: 'X' })],
      ['DELETE /supplier-contracts', () => agent.api.del(`/supplier-contracts/${contract.id}`)],
      ['POST /hotels', () => agent.api.post('/hotels', { name: 'X', city: 'Makkah' })],
      ['PATCH /hotels', () => agent.api.patch(`/hotels/${hotel.id}`, { name: 'X' })],
      ['archive hotel', () => agent.api.post(`/hotels/${hotel.id}/archive`)],
      ['DELETE /hotels', () => agent.api.del(`/hotels/${hotel.id}`)],
      ['POST /services', () => agent.api.post('/services', { kind: 'visa', name: 'X' })],
      ['PATCH /services', () => agent.api.patch(`/services/${service.id}`, { name: 'X' })],
      ['archive service', () => agent.api.post(`/services/${service.id}/archive`)],
      ['DELETE /services', () => agent.api.del(`/services/${service.id}`)],
    ];
    for (const [label, call] of writes) expect((await call()).status, label).toBe(403);

    const cashier = await a.userWithRole('cashier');
    for (const url of ['/suppliers', '/supplier-contracts', '/hotels', '/services']) expect((await cashier.api.get(url)).status, url).toBe(403);
    // Nothing changed.
    expect((await a.api.get(`/suppliers/${supplier.id}`)).body).toMatchObject({ name: supplier.name, is_active: true });
  });

  it('keeps one agency out of another agency records', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const supplier = await makeSupplier(a, { name: 'Privé A' });
    const hotel = (await a.api.post('/hotels', { name: 'Hôtel A', city: 'Makkah' })).body;
    const service = (await a.api.post('/services', { kind: 'visa', code: 'V1', name: 'Visa A' })).body;
    const contract = (await a.api.post('/supplier-contracts', { supplier_id: supplier.id, kind: 'general' })).body;

    for (const url of [`/suppliers/${supplier.id}`, `/hotels/${hotel.id}`, `/services/${service.id}`, `/supplier-contracts/${contract.id}`]) {
      expect((await b.api.get(url)).status, url).toBe(404);
      expect((await b.api.patch(url, {})).status, url).toBe(404);
      expect((await b.api.del(url)).status, url).toBe(404);
    }
    expect((await b.api.post(`/suppliers/${supplier.id}/archive`)).status).toBe(404);
    expect((await b.api.get('/suppliers')).body.total).toBe(0);
    expect((await b.api.get('/hotels')).body.total).toBe(0);
    // Another agency's supplier cannot be linked, even though the foreign key alone would accept it.
    expect((await b.api.post('/hotels', { name: 'Hôtel B', city: 'Makkah', supplier_id: supplier.id })).status).toBe(404);
    expect((await b.api.post('/services', { kind: 'visa', name: 'Visa B', supplier_id: supplier.id })).status).toBe(404);
    expect((await b.api.post('/supplier-contracts', { supplier_id: supplier.id, kind: 'general' })).status).toBe(404);
    // The same service code is free in another agency.
    expect((await b.api.post('/services', { kind: 'visa', code: 'V1', name: 'Visa B' })).status).toBe(200);
    expect((await a.api.get(`/suppliers/${supplier.id}`)).body.is_active).toBe(true);
  });
});
