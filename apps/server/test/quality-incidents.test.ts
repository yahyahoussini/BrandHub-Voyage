// Quality: the incident state machine with its work items, and supplier reviews.
import { describe, expect, it } from 'vitest';
import { type TestAgency, makeAgency, makeBooking, makeDeparture, uniq } from './helpers';

const year = new Date().getFullYear();

async function makeSupplier(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('supplier', { kind: 'hotel', name: uniq('Fournisseur '), country: 'SA', city: 'Makkah', ...over }));
}

async function criticalItems(a: TestAgency, incidentId: string): Promise<any[]> {
  return a.tenant((db) => db.query(`SELECT * FROM work_item WHERE kind = 'incident_critical' AND entity_id = $1 ORDER BY created_at`, [incidentId]));
}

describe('incidents', () => {
  it('numbers incidents, completes their links and walks the state machine', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{ first_name: 'Driss', last_name: 'Tazi' }]);
    const supplier = await makeSupplier(a, { name: 'Transport Al Haramain', kind: 'transport' });

    // Only the traveller is given: the booking and the departure follow.
    const created = await a.api.post('/incidents', {
      category: 'lost_luggage',
      title: 'Valise non livrée à Jeddah',
      description: 'Bagage resté à Casablanca.',
      booking_traveller_id: bk.travellers[0].id,
      supplier_id: supplier.id,
      cost_minor: 45000,
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      ref: `INC-${year}-00001`,
      status: 'open',
      severity: 'medium',
      category: 'lost_luggage',
      booking_traveller_id: bk.travellers[0].id,
      booking_id: bk.booking.id,
      departure_id: dep.departure.id,
      supplier_id: supplier.id,
      cost_minor: 45000,
      reported_by: a.ownerId,
      resolution: null,
      resolved_at: null,
      booking_ref: bk.booking.ref,
      departure_code: dep.departure.code,
      supplier_name: 'Transport Al Haramain',
      traveller_name: 'Driss Tazi',
      reported_by_name: 'Propriétaire Test',
    });
    const id = created.body.id as string;
    expect(await criticalItems(a, id)).toHaveLength(0);
    const next = await a.api.post('/incidents', { category: 'hotel', severity: 'low', title: 'Climatisation en panne', departure_id: dep.departure.id });
    expect(next.body.ref).toBe(`INC-${year}-00002`);

    // open → in_progress → resolved → closed, nothing else.
    const skip = await a.api.post(`/incidents/${id}/status`, { to: 'resolved', resolution: 'Valise retrouvée' });
    expect(skip.status).toBe(422);
    expect(skip.body.error.code).toBe('bad_status');
    expect(skip.body.error.details).toMatchObject({ from: 'open', to: 'resolved', allowed: ['in_progress'] });
    expect((await a.api.post(`/incidents/${id}/status`, { to: 'closed' })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/incidents/${id}/status`, { to: 'open' })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/incidents/${id}/status`, { to: 'archived' })).status).toBe(400);

    const started = await a.api.post(`/incidents/${id}/status`, { to: 'in_progress' });
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('in_progress');
    const noAnswer = await a.api.post(`/incidents/${id}/status`, { to: 'resolved', resolution: '  ' });
    expect(noAnswer.status).toBe(422);
    expect(noAnswer.body.error.code).toBe('resolution_required');
    const early = await a.api.patch(`/incidents/${id}`, { resolution: 'Trop tôt' });
    expect(early.body.error.code).toBe('bad_status');

    const resolved = await a.api.post(`/incidents/${id}/status`, { to: 'resolved', resolution: 'Valise livrée à l’hôtel le lendemain.' });
    expect(resolved.body).toMatchObject({ status: 'resolved', resolution: 'Valise livrée à l’hôtel le lendemain.' });
    expect(resolved.body.resolved_at).toBeTruthy();
    const corrected = await a.api.patch(`/incidents/${id}`, { resolution: 'Valise livrée à l’hôtel le surlendemain.', cost_minor: 60000 });
    expect(corrected.body).toMatchObject({ resolution: 'Valise livrée à l’hôtel le surlendemain.', cost_minor: 60000, status: 'resolved' });
    expect((await a.api.patch(`/incidents/${id}`, { resolution: '' })).body.error.code).toBe('resolution_required');

    // Reopened: no longer resolved, the old answer stays in the journal only.
    const reopened = await a.api.post(`/incidents/${id}/status`, { to: 'in_progress' });
    expect(reopened.body).toMatchObject({ status: 'in_progress', resolution: null, resolved_at: null });
    await a.api.post(`/incidents/${id}/status`, { to: 'resolved', resolution: 'Dédommagement versé.' });
    const closed = await a.api.post(`/incidents/${id}/status`, { to: 'closed' });
    expect(closed.body).toMatchObject({ status: 'closed', resolution: 'Dédommagement versé.' });
    for (const to of ['open', 'in_progress', 'resolved', 'closed']) {
      const res = await a.api.post(`/incidents/${id}/status`, { to, resolution: 'x' });
      expect(res.body.error.code).toBe('bad_status');
    }
    const frozen = await a.api.patch(`/incidents/${id}`, { title: 'Autre titre' });
    expect(frozen.status).toBe(422);
    expect(frozen.body.error.code).toBe('incident_closed');

    const journal = await a.tenant((db) => db.query(`SELECT action, detail FROM audit_log WHERE entity_type = 'incident' AND entity_id = $1 ORDER BY id`, [id]));
    expect(journal.map((j) => j.action)).toEqual([
      'incident.created',
      'incident.status_changed',
      'incident.status_changed',
      'incident.updated',
      'incident.status_changed',
      'incident.status_changed',
      'incident.status_changed',
    ]);
    expect(journal[4]?.detail).toMatchObject({ from: 'resolved', to: 'in_progress', previous_resolution: 'Valise livrée à l’hôtel le surlendemain.' });

    // Lists and filters.
    expect((await a.api.get('/incidents')).body.total).toBe(2);
    const active = await a.api.get('/incidents?active=true');
    expect(active.body.items.map((i: any) => i.ref)).toEqual([`INC-${year}-00002`]);
    expect((await a.api.get('/incidents?active=false')).body.total).toBe(1);
    expect((await a.api.get('/incidents?status=closed&category=lost_luggage')).body.total).toBe(1);
    expect((await a.api.get(`/incidents?supplier_id=${supplier.id}`)).body.total).toBe(1);
    expect((await a.api.get(`/incidents?departure_id=${dep.departure.id}&severity=low`)).body.total).toBe(1);
    expect((await a.api.get('/incidents?q=valise')).body.total).toBe(1);
    expect((await a.api.get('/incidents?severity=enormous')).status).toBe(400);
    expect((await a.api.get(`/incidents/${id}`)).body.ref).toBe(`INC-${year}-00001`);
  });

  it('keeps an urgent work item open for as long as a critical incident is not resolved', async () => {
    const a = await makeAgency();
    const guide = await a.userWithRole('guide');
    const created = await guide.api.post('/incidents', { category: 'health', severity: 'critical', title: 'Hospitalisation à Médine', assigned_to: a.ownerId });
    expect(created.status).toBe(200);
    expect(created.body.reported_by).toBe(guide.userId);
    const id = created.body.id as string;
    let items = await criticalItems(a, id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ priority: 'urgent', status: 'open', entity_type: 'incident', assigned_to: a.ownerId, created_by: guide.userId });
    expect(items[0].title).toContain(created.body.ref);

    // Handed to someone else: the open item follows. Raising again does not create a second one.
    await a.api.patch(`/incidents/${id}`, { assigned_to: guide.userId });
    await a.api.post(`/incidents/${id}/status`, { to: 'in_progress' });
    items = await criticalItems(a, id);
    expect(items).toHaveLength(1);
    expect(items[0].assigned_to).toBe(guide.userId);

    await a.api.post(`/incidents/${id}/status`, { to: 'resolved', resolution: 'Sortie de l’hôpital, rapatriement organisé.' });
    items = await criticalItems(a, id);
    expect(items.map((i) => i.status)).toEqual(['done']);
    expect(items[0].done_by).toBe(a.ownerId);

    await a.api.post(`/incidents/${id}/status`, { to: 'open' });
    items = await criticalItems(a, id);
    expect(items.map((i) => i.status)).toEqual(['done', 'open']);

    // No longer critical: nothing urgent is left. Critical again: it comes back.
    await a.api.patch(`/incidents/${id}`, { severity: 'high' });
    expect((await criticalItems(a, id)).filter((i) => i.status === 'open')).toHaveLength(0);
    await a.api.patch(`/incidents/${id}`, { severity: 'critical' });
    expect((await criticalItems(a, id)).filter((i) => i.status === 'open')).toHaveLength(1);
  });

  it('refuses links that do not fit together or belong to someone else', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const dep = await makeDeparture(a);
    const otherDep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{}]);
    const otherBk = await makeBooking(a, otherDep, [{}]);
    const foreignSupplier = await makeSupplier(b);
    const foreignDep = await makeDeparture(b);
    const base = { category: 'transport', title: 'Bus en retard' };

    const wrongDeparture = await a.api.post('/incidents', { ...base, booking_id: bk.booking.id, departure_id: otherDep.departure.id });
    expect(wrongDeparture.status).toBe(422);
    expect(wrongDeparture.body.error.code).toBe('link_mismatch');
    const wrongBooking = await a.api.post('/incidents', { ...base, booking_id: bk.booking.id, booking_traveller_id: otherBk.travellers[0].id });
    expect(wrongBooking.body.error.code).toBe('link_mismatch');
    expect((await a.api.post('/incidents', { ...base, supplier_id: foreignSupplier.id })).status).toBe(404);
    expect((await a.api.post('/incidents', { ...base, departure_id: foreignDep.departure.id })).status).toBe(404);
    expect((await a.api.post('/incidents', { ...base, assigned_to: b.ownerId })).status).toBe(404);
    expect((await a.api.post('/incidents', { ...base, category: 'weather' })).status).toBe(400);
    expect((await a.api.post('/incidents', { ...base, cost_minor: -5 })).status).toBe(400);
    expect((await a.api.post('/incidents', { ...base, status: 'closed' })).status).toBe(400);
    expect((await a.api.get('/incidents')).body.total).toBe(0);

    const ok = await a.api.post('/incidents', { ...base, booking_id: bk.booking.id });
    expect(ok.body.departure_id).toBe(dep.departure.id);
    const moved = await a.api.patch(`/incidents/${ok.body.id}`, { booking_id: otherBk.booking.id, departure_id: null });
    expect(moved.body).toMatchObject({ booking_id: otherBk.booking.id, departure_id: otherDep.departure.id });
    const clash = await a.api.patch(`/incidents/${ok.body.id}`, { departure_id: dep.departure.id });
    expect(clash.body.error.code).toBe('link_mismatch');
    expect((await a.api.patch(`/incidents/${ok.body.id}`, { status: 'closed' })).status).toBe(400);

    // The other agency cannot read or change it.
    expect((await b.api.get(`/incidents/${ok.body.id}`)).status).toBe(404);
    expect((await b.api.patch(`/incidents/${ok.body.id}`, { title: 'Pris' })).status).toBe(404);
    expect((await b.api.post(`/incidents/${ok.body.id}/status`, { to: 'in_progress' })).status).toBe(404);
    expect((await b.api.get('/incidents')).body.total).toBe(0);
  });

  it('lets only people with the quality permissions in', async () => {
    const a = await makeAgency();
    const created = await a.api.post('/incidents', { category: 'other', title: 'Réclamation' });
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/incidents')).status).toBe(403);
    expect((await cashier.api.post('/incidents', { category: 'other', title: 'x' })).status).toBe(403);
    const sales = await a.userWithRole('sales_agent');
    expect((await sales.api.get(`/incidents/${created.body.id}`)).status).toBe(200);
    expect((await sales.api.post('/incidents', { category: 'other', title: 'x' })).status).toBe(403);
    expect((await sales.api.patch(`/incidents/${created.body.id}`, { title: 'y' })).status).toBe(403);
    expect((await sales.api.post(`/incidents/${created.body.id}/status`, { to: 'in_progress' })).status).toBe(403);
  });
});

describe('supplier reviews', () => {
  it('records reviews, averages them per supplier and ranks suppliers', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const dep = await makeDeparture(a);
    const hotel = await makeSupplier(a, { name: 'Hôtel Dar Al Iman', kind: 'hotel' });
    const bus = await makeSupplier(a, { name: 'Autocars Atlas', kind: 'transport' });
    const neverRated = await makeSupplier(a, { name: 'Sans avis', kind: 'hotel' });
    const foreign = await makeSupplier(b);
    const operations = await a.userWithRole('operations');

    const first = await a.api.post('/supplier-reviews', { supplier_id: hotel.id, departure_id: dep.departure.id, rating: 5, comment: 'Chambres prêtes à l’arrivée.' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ supplier_id: hotel.id, departure_id: dep.departure.id, rating: 5, user_id: a.ownerId });
    expect((await operations.api.post('/supplier-reviews', { supplier_id: hotel.id, rating: 4 })).status).toBe(200);
    expect((await a.api.post('/supplier-reviews', { supplier_id: bus.id, rating: 2, comment: 'Retards répétés.' })).status).toBe(200);

    expect((await a.api.post('/supplier-reviews', { supplier_id: hotel.id, rating: 0 })).status).toBe(400);
    expect((await a.api.post('/supplier-reviews', { supplier_id: hotel.id, rating: 4.5 })).status).toBe(400);
    expect((await a.api.post('/supplier-reviews', { supplier_id: foreign.id, rating: 3 })).status).toBe(404);
    expect((await a.api.post('/supplier-reviews', { supplier_id: hotel.id, departure_id: (await makeDeparture(b)).departure.id, rating: 3 })).status).toBe(404);

    const reviews = await a.api.get(`/suppliers/${hotel.id}/reviews`);
    expect(reviews.status).toBe(200);
    expect(reviews.body).toMatchObject({ supplier: { id: hotel.id, name: 'Hôtel Dar Al Iman', kind: 'hotel' }, average: 4.5, count: 2, total: 2 });
    expect(reviews.body.items.map((r: any) => r.rating).sort()).toEqual([4, 5]);
    expect(reviews.body.items.find((r: any) => r.rating === 5)).toMatchObject({ user_name: 'Propriétaire Test', departure_code: dep.departure.code });
    const none = await a.api.get(`/suppliers/${neverRated.id}/reviews`);
    expect(none.body).toMatchObject({ average: null, count: 0, items: [] });

    const ranking = await a.api.get('/supplier-reviews/ranking');
    expect(ranking.body.total).toBe(2);
    expect(ranking.body.items.map((r: any) => [r.name, r.average, r.count])).toEqual([
      ['Hôtel Dar Al Iman', 4.5, 2],
      ['Autocars Atlas', 2, 1],
    ]);
    const transport = await a.api.get('/supplier-reviews/ranking?kind=transport');
    expect(transport.body.items.map((r: any) => r.supplier_id)).toEqual([bus.id]);
    expect((await a.api.get('/supplier-reviews/ranking?kind=spaceline')).status).toBe(400);

    // Permissions and isolation.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/supplier-reviews/ranking')).status).toBe(403);
    const sales = await a.userWithRole('sales_agent');
    expect((await sales.api.get(`/suppliers/${hotel.id}/reviews`)).status).toBe(200);
    expect((await sales.api.post('/supplier-reviews', { supplier_id: hotel.id, rating: 1 })).status).toBe(403);
    expect((await b.api.get(`/suppliers/${hotel.id}/reviews`)).status).toBe(404);
    expect((await b.api.get('/supplier-reviews/ranking')).body.total).toBe(0);
    const audit = await a.tenant((db) => db.scalar<number>(`SELECT count(*)::int FROM audit_log WHERE action = 'supplier_review.created'`));
    expect(audit).toBe(3);
  });
});
