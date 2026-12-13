// The to-do list: tasks written by hand, items raised by other modules, who sees which, and the life of an item.
import { beforeAll, describe, expect, it } from 'vitest';
import { raiseWorkItem } from '../src/domain/work-items';
import { makeAgency, makeBooking, makeClient, makeDeparture, makePerson, type TestAgency, type TestDeparture, uniq } from './helpers';

async function auditActions(a: TestAgency, entityId: string): Promise<string[]> {
  const rows = await a.tenant((db) => db.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [entityId]));
  return rows.map((r) => r.action as string);
}

describe('work items', () => {
  let a: TestAgency;
  let dep: TestDeparture;

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a);
  });

  it('refuses a caller who is not signed in', async () => {
    const anonymous = makeClient(a.app);
    expect((await anonymous.get('/work-items')).status).toBe(401);
    expect((await anonymous.post('/work-items', { title: 'Sans session' })).status).toBe(401);
  });

  it('creates a task by hand and walks it through assign, snooze, done, reopen and dismiss', async () => {
    const agent = await a.userWithRole('sales_agent');
    const title = `Rappeler le client ${uniq()}`;
    const due = new Date(Date.now() + 3 * 3600_000).toISOString();

    const created = await a.api.post('/work-items', { title, detail: '', due_at: due, priority: 'high' });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body).toMatchObject({
      kind: 'task',
      title,
      detail: null,
      priority: 'high',
      status: 'open',
      assigned_to: null,
      assigned_to_name: null,
      created_by: a.ownerId,
      created_by_name: 'Propriétaire Test',
      branch_id: a.branchId,
      entity_type: null,
      entity_id: null,
      snoozed_until: null,
      is_snoozed: false,
    });
    expect(new Date(created.body.due_at).toISOString()).toBe(due);
    const id = created.body.id as string;

    // Not assigned yet: it is in "all", not in "mine".
    const mineBefore = await a.api.get('/work-items');
    expect(mineBefore.body.items.some((i: any) => i.id === id)).toBe(false);
    const all = await a.api.get(`/work-items?scope=all&q=${encodeURIComponent(title)}`);
    expect(all.body.total).toBe(1);
    expect(all.body.items[0].id).toBe(id);

    const assigned = await a.api.post(`/work-items/${id}/assign`, { assigned_to: agent.userId });
    expect(assigned.status).toBe(200);
    expect(assigned.body).toMatchObject({ assigned_to: agent.userId, assigned_to_name: 'Test sales_agent' });
    const agentMine = await agent.api.get('/work-items');
    expect(agentMine.body.items.map((i: any) => i.id)).toContain(id);
    expect((await a.api.get(`/work-items?scope=all&assigned_to=${agent.userId}`)).body.items.map((i: any) => i.id)).toEqual([id]);

    // Put aside until tomorrow: still open, flagged, and filterable.
    const until = new Date(Date.now() + 86400_000).toISOString();
    const snoozed = await agent.api.post(`/work-items/${id}/snooze`, { until });
    expect(snoozed.status).toBe(200);
    expect(snoozed.body).toMatchObject({ status: 'open', is_snoozed: true });
    expect(new Date(snoozed.body.snoozed_until).toISOString()).toBe(until);
    expect((await agent.api.get('/work-items?snoozed=false')).body.items.some((i: any) => i.id === id)).toBe(false);
    expect((await agent.api.get('/work-items?snoozed=true')).body.items.map((i: any) => i.id)).toEqual([id]);

    const past = await agent.api.post(`/work-items/${id}/snooze`, { until: new Date(Date.now() - 60_000).toISOString() });
    expect(past.status).toBe(422);
    expect(past.body.error.code).toBe('snooze_in_past');

    const back = await agent.api.post(`/work-items/${id}/snooze`, { until: null });
    expect(back.body).toMatchObject({ snoozed_until: null, is_snoozed: false });

    const done = await agent.api.post(`/work-items/${id}/done`);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'done', done_by: agent.userId, done_by_name: 'Test sales_agent' });
    expect(done.body.done_at).toBeTruthy();

    // Closed: no second close, no assignment, no snooze.
    for (const [url, body] of [
      [`/work-items/${id}/done`, {}],
      [`/work-items/${id}/dismiss`, {}],
      [`/work-items/${id}/assign`, { assigned_to: null }],
      [`/work-items/${id}/snooze`, { until }],
    ] as const) {
      const res = await agent.api.post(url, body);
      expect(res.status, url).toBe(422);
      expect(res.body.error.code).toBe('bad_status');
    }
    expect((await agent.api.get('/work-items')).body.items.some((i: any) => i.id === id)).toBe(false);
    expect((await agent.api.get('/work-items?status=done')).body.items.map((i: any) => i.id)).toContain(id);

    const reopened = await agent.api.post(`/work-items/${id}/reopen`);
    expect(reopened.body).toMatchObject({ status: 'open', done_by: null, done_at: null });
    expect((await agent.api.post(`/work-items/${id}/reopen`)).body.error.code).toBe('bad_status');

    const dismissed = await a.api.post(`/work-items/${id}/dismiss`, { reason: 'Le client a rappelé de lui-même' });
    expect(dismissed.body).toMatchObject({ status: 'dismissed', done_by: a.ownerId });
    expect((await a.api.get('/work-items?scope=all&status=dismissed')).body.items.map((i: any) => i.id)).toContain(id);

    expect(await auditActions(a, id)).toEqual([
      'work_item.created',
      'work_item.assigned',
      'work_item.snoozed',
      'work_item.unsnoozed',
      'work_item.done',
      'work_item.reopened',
      'work_item.dismissed',
    ]);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'work_item.dismissed'`, [id]));
    expect(journal.detail.reason).toBe('Le client a rappelé de lui-même');
  });

  it('validates what it is given', async () => {
    expect((await a.api.post('/work-items', {})).status).toBe(400);
    expect((await a.api.post('/work-items', { title: '   ' })).status).toBe(400);
    expect((await a.api.post('/work-items', { title: 'Priorité inconnue', priority: 'critical' })).status).toBe(400);
    expect((await a.api.post('/work-items', { title: 'Champ en trop', colour: 'red' })).status).toBe(400);
    expect((await a.api.post('/work-items', { title: 'Lien incomplet', entity_type: 'booking' })).status).toBe(400);
    expect((await a.api.post('/work-items', { title: 'Lien inconnu', entity_type: 'spaceship', entity_id: a.ownerId })).status).toBe(400);
    expect((await a.api.post('/work-items', { title: 'Date fausse', due_at: 'demain' })).status).toBe(400);
    expect((await a.api.get('/work-items?scope=theirs')).status).toBe(400);

    const ghost = '00000000-0000-4000-8000-000000000000';
    expect((await a.api.post('/work-items', { title: 'Collègue inconnu', assigned_to: ghost })).status).toBe(404);
    expect((await a.api.post('/work-items', { title: 'Dossier inconnu', entity_type: 'booking', entity_id: ghost })).status).toBe(404);
    expect((await a.api.post('/work-items', { title: 'Agence inconnue', branch_id: ghost })).status).toBe(404);
    expect((await a.api.get(`/work-items/${ghost}`)).status).toBe(404);
    expect((await a.api.post(`/work-items/${ghost}/done`)).status).toBe(404);

    const gone = await a.userWithRole('viewer');
    await a.tenant((db) => db.exec('UPDATE app_user SET is_active = false WHERE id = $1', [gone.userId]));
    const inactive = await a.api.post('/work-items', { title: 'Collègue parti', assigned_to: gone.userId });
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.code).toBe('assignee_inactive');
  });

  it('links a task to a record the author may read, and takes the record\'s branch', async () => {
    const other = await a.tenant((db) => db.insert('branch', { code: uniq('B').toUpperCase(), name: 'Agence Agadir' }));
    const bk = await makeBooking(a, dep, [{}], { branch_id: other.id });
    const person = await makePerson(a);

    const onBooking = await a.api.post('/work-items', { title: 'Vérifier le contrat signé', entity_type: 'booking', entity_id: bk.booking.id });
    expect(onBooking.status).toBe(200);
    expect(onBooking.body).toMatchObject({ entity_type: 'booking', entity_id: bk.booking.id, branch_id: other.id });

    const onPerson = await a.api.post('/work-items', { title: 'Demander la photo', entity_type: 'person', entity_id: person.id, branch_id: null });
    expect(onPerson.body).toMatchObject({ entity_type: 'person', entity_id: person.id, branch_id: null });

    // A guide reads bookings but not the customer register.
    const guide = await a.userWithRole('guide');
    expect((await guide.api.post('/work-items', { title: 'Sans droit', entity_type: 'person', entity_id: person.id })).status).toBe(403);
    // A cashier of the head office does not reach a file of the Agadir branch, nor that branch itself.
    const cashier = await a.userWithRole('cashier', { branchId: a.branchId });
    expect((await cashier.api.post('/work-items', { title: 'Autre agence', entity_type: 'booking', entity_id: bk.booking.id })).status).toBe(404);
    expect((await cashier.api.post('/work-items', { title: 'Autre agence', branch_id: other.id })).status).toBe(404);
  });

  it('shows an item only to people who may read what it is about, in their branches, or who are in charge of it', async () => {
    const other = await a.tenant((db) => db.insert('branch', { code: uniq('B').toUpperCase(), name: 'Agence Fès' }));
    const bkHere = await makeBooking(a, dep);
    const bkThere = await makeBooking(a, dep, [{}], { branch_id: other.id });
    const tag = uniq('scope');
    const ids = await a.tenant(async (db) => ({
      payment: await raiseWorkItem(db, { kind: 'cheque_bounced', title: `${tag} chèque impayé`, entity_type: 'payment', entity_id: bkHere.booking.id, branch_id: a.branchId, priority: 'urgent' }),
      bookingHere: await raiseWorkItem(db, { kind: 'cash_threshold', title: `${tag} seuil espèces`, entity_type: 'booking', entity_id: bkHere.booking.id, branch_id: a.branchId, priority: 'high' }),
      bookingThere: await raiseWorkItem(db, { kind: 'cash_threshold', title: `${tag} seuil espèces Fès`, entity_type: 'booking', entity_id: bkThere.booking.id, branch_id: other.id, priority: 'high' }),
      unknown: await raiseWorkItem(db, { kind: 'mystery', title: `${tag} autre`, entity_type: 'spaceship', entity_id: bkHere.booking.id, branch_id: a.branchId }),
      plain: await raiseWorkItem(db, { kind: 'task', title: `${tag} tâche libre`, branch_id: a.branchId, priority: 'low' }),
    }));
    const seenBy = async (api: TestAgency['api']) => {
      const res = await api.get(`/work-items?scope=all&q=${tag}&limit=100`);
      expect(res.status).toBe(200);
      return res.body.items.map((i: any) => i.id as string);
    };

    // The owner reads everything the list knows how to protect; the unknown kind stays with its author and assignee.
    const ownerSees = await seenBy(a.api);
    expect([...ownerSees].sort()).toEqual([ids.payment, ids.bookingHere, ids.bookingThere, ids.plain].sort());
    expect(ownerSees[0]).toBe(ids.payment);
    expect(ownerSees[3]).toBe(ids.plain);

    // Operations: no payments.read, every branch.
    const ops = await a.userWithRole('operations');
    expect((await seenBy(ops.api)).sort()).toEqual([ids.bookingHere, ids.bookingThere, ids.plain].sort());
    expect((await ops.api.get(`/work-items/${ids.payment}`)).status).toBe(404);
    expect((await ops.api.post(`/work-items/${ids.payment}/done`)).status).toBe(404);

    // A cashier limited to the head office: payments and bookings, but not the other branch's.
    const cashier = await a.userWithRole('cashier', { branchId: a.branchId });
    expect((await seenBy(cashier.api)).sort()).toEqual([ids.payment, ids.bookingHere, ids.plain].sort());
    expect((await cashier.api.post(`/work-items/${ids.bookingThere}/snooze`, { until: new Date(Date.now() + 3600_000).toISOString() })).status).toBe(404);

    // Once an item is handed to someone, they see it whatever their rights, and they can close it.
    await a.tenant((db) => db.exec('UPDATE work_item SET assigned_to = $2 WHERE id = ANY($1::uuid[])', [[ids.bookingThere, ids.unknown], cashier.userId]));
    expect((await seenBy(cashier.api)).sort()).toEqual([ids.payment, ids.bookingHere, ids.bookingThere, ids.unknown, ids.plain].sort());
    expect((await cashier.api.post(`/work-items/${ids.unknown}/done`)).status).toBe(200);

    // Sorted by urgency first.
    const sorted = await a.api.get(`/work-items?scope=all&q=${tag}`);
    expect(sorted.body.items.map((i: any) => i.priority)).toEqual(['urgent', 'high', 'high', 'low']);
    expect((await a.api.get(`/work-items?scope=all&q=${tag}&kind=cash_threshold`)).body.total).toBe(2);
    expect((await a.api.get(`/work-items?scope=all&q=${tag}&priority=urgent`)).body.total).toBe(1);
    expect((await a.api.get(`/work-items?scope=all&q=${tag}&entity_type=booking&entity_id=${bkThere.booking.id}`)).body.items.map((i: any) => i.id)).toEqual([ids.bookingThere]);
  });

  it('refuses to reopen an item when the same one was raised again', async () => {
    const bk = await makeBooking(a, dep);
    const first = await a.tenant((db) => raiseWorkItem(db, { kind: 'cash_threshold', title: 'Seuil espèces atteint', entity_type: 'booking', entity_id: bk.booking.id, branch_id: a.branchId }));
    expect((await a.api.post(`/work-items/${first}/dismiss`)).status).toBe(200);
    const second = await a.tenant((db) => raiseWorkItem(db, { kind: 'cash_threshold', title: 'Seuil espèces atteint', entity_type: 'booking', entity_id: bk.booking.id, branch_id: a.branchId }));
    expect(second).not.toBe(first);
    const res = await a.api.post(`/work-items/${first}/reopen`);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'already_open', details: { work_item_id: second } });
  });

  it('keeps one agency\'s items away from another', async () => {
    const b = await makeAgency({ tradeName: 'Autre Agence' });
    const mine = await a.api.post('/work-items', { title: `Privé ${uniq()}`, assigned_to: a.ownerId });
    expect(mine.status).toBe(200);
    expect((await b.api.get(`/work-items/${mine.body.id}`)).status).toBe(404);
    expect((await b.api.post(`/work-items/${mine.body.id}/done`)).status).toBe(404);
    expect((await b.api.post(`/work-items/${mine.body.id}/assign`, { assigned_to: b.ownerId })).status).toBe(404);
    expect((await b.api.get('/work-items?scope=all&status=all')).body.items.some((i: any) => i.id === mine.body.id)).toBe(false);
    // A colleague of another agency cannot be put in charge.
    expect((await a.api.post(`/work-items/${mine.body.id}/assign`, { assigned_to: b.ownerId })).status).toBe(404);
    expect((await a.api.get(`/work-items/${mine.body.id}`)).body.assigned_to).toBe(a.ownerId);
  });
});
