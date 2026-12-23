// GET /dashboard: every block reflects real rows, appears only with the right that opens it, and stays inside the
// caller's branches and agency.
import { formatMoney } from '@voyage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { raiseWorkItem } from '../src/domain/work-items';
import { ADULT_MINOR, addBranch, addIncident, addPassport, addPayment, addSchedule, agencyDay, auditCount, hoursFromNow, openCashSession } from './dashboard.fixtures';
import { makeAgency, makeBooking, makeClient, makeDeparture, type TestAgency, type TestBooking, type TestDeparture } from './helpers';

const MONEY_BLOCKS = ['receipts_today', 'balances', 'instruments_due'];

describe('dashboard', () => {
  let a: TestAgency;
  let dep: TestDeparture;
  let sold: TestBooking;
  let option: TestBooking;
  let lcn: any;
  let cheque: any;

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a, { departs_on: agencyDay(20), returns_on: agencyDay(34), visa_deadline: agencyDay(5) });

    // One sold file of two adults with an instalment 10 days late, partly paid.
    sold = await makeBooking(a, dep, [{ first_name: 'Khadija', last_name: 'Amrani' }, { first_name: 'Youssef', last_name: 'Amrani' }]);
    const deposit = await addSchedule(a, sold.booking.id, 1, agencyDay(-10), ADULT_MINOR);
    const rest = await addSchedule(a, sold.booking.id, 2, agencyDay(10), ADULT_MINOR);
    const session = await openCashSession(a, a.ownerId, 100_000);
    await addPayment(a, { booking_id: sold.booking.id, schedule_id: deposit.id, amount_minor: 500_000, method: 'transfer' });
    await addPayment(a, { booking_id: sold.booking.id, schedule_id: deposit.id, amount_minor: 200_000, method: 'cash', stamp_duty_minor: 500, cash_session_id: session.id });
    cheque = await addPayment(a, {
      booking_id: sold.booking.id, schedule_id: deposit.id, amount_minor: 300_000, method: 'cheque', received_at: hoursFromNow(-36),
      instrument_no: 'CHQ-0001', instrument_bank: 'Banque Populaire', instrument_holder: 'Khadija Amrani', instrument_due_on: agencyDay(3), instrument_status: 'in_hand',
    });
    lcn = await addPayment(a, {
      booking_id: sold.booking.id, schedule_id: rest.id, amount_minor: 150_000, method: 'lcn', received_at: hoursFromNow(-120),
      instrument_no: 'LCN-0001', instrument_bank: 'Attijariwafa Bank', instrument_holder: 'Khadija Amrani', instrument_due_on: agencyDay(-1), instrument_status: 'in_hand',
    });
    // Paper that came back unpaid, a voided receipt, a cheque already at the bank and one due later: none of them counts.
    await addPayment(a, {
      booking_id: sold.booking.id, amount_minor: 400_000, method: 'cheque',
      instrument_no: 'CHQ-0002', instrument_bank: 'CIH', instrument_holder: 'Khadija Amrani', instrument_due_on: agencyDay(1), instrument_status: 'bounced',
    });
    await addPayment(a, { booking_id: sold.booking.id, amount_minor: 100_000, method: 'transfer', status: 'void', void_reason: 'Saisie en double', voided_by: a.ownerId, voided_at: new Date().toISOString() });

    // Options: one that expires in ten hours, one in five days, one whose time has passed.
    option = await makeBooking(a, dep, [{ first_name: 'Samira', last_name: 'Tazi' }], { status: 'option', confirmed_at: null, option_expires_at: hoursFromNow(10) });
    await makeBooking(a, dep, [{}], { status: 'option', confirmed_at: null, option_expires_at: hoursFromNow(120) });
    await makeBooking(a, dep, [{}], { status: 'option', confirmed_at: null, option_expires_at: hoursFromNow(-2) });

    // Papers: one mandatory document missing, one optional (does not count), one visa not started, one submitted.
    await a.tenant(async (db) => {
      const mandatory = await db.insert('document_requirement', { departure_id: dep.departure.id, code: 'PASSEPORT', label: 'Passeport', document_kind: 'passport' });
      const optional = await db.insert('document_requirement', { departure_id: dep.departure.id, code: 'PHOTO', label: 'Photo', is_mandatory: false });
      await db.insert('document_check', { booking_traveller_id: sold.travellers[0].id, requirement_id: mandatory.id, status: 'missing' });
      await db.insert('document_check', { booking_traveller_id: sold.travellers[1].id, requirement_id: mandatory.id, status: 'verified' });
      await db.insert('document_check', { booking_traveller_id: sold.travellers[1].id, requirement_id: optional.id, status: 'missing' });
      await db.insert('visa_case', { booking_traveller_id: sold.travellers[0].id, departure_id: dep.departure.id, status: 'not_started' });
      await db.insert('visa_case', { booking_traveller_id: sold.travellers[1].id, departure_id: dep.departure.id, status: 'submitted' });
    });
    // Khadija's passport ends two months after the return: the agency asks for six.
    await addPassport(a, sold.travellers[0].person.id, agencyDay(34 + 60));
    await addPassport(a, sold.travellers[1].person.id, agencyDay(34 + 400));

    await addIncident(a, { severity: 'critical', status: 'open' });
    await addIncident(a, { severity: 'low', status: 'in_progress' });
    await addIncident(a, { severity: 'high', status: 'resolved', resolution: 'Chambre changée', resolved_at: new Date().toISOString() });
  });

  it('refuses a caller who is not signed in', async () => {
    expect((await makeClient(a.app).get('/dashboard')).status).toBe(401);
  });

  it('shows the owner every block with the figures of the day', async () => {
    const before = await auditCount(a);
    const res = await a.api.get('/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const d = res.body;
    expect(d).toMatchObject({ day: agencyDay(0), timezone: 'Africa/Casablanca', currency: 'MAD' });

    // Today's receipts: the transfer and the cash; yesterday's cheque, the bounced one and the voided one are out.
    expect(d.receipts_today).toEqual({
      day: agencyDay(0),
      by_method: [
        { currency: 'MAD', method: 'cash', count: 1, amount_minor: 200_000, stamp_duty_minor: 500, collected_minor: 200_500 },
        { currency: 'MAD', method: 'transfer', count: 1, amount_minor: 500_000, stamp_duty_minor: 0, collected_minor: 500_000 },
      ],
      totals: [{ currency: 'MAD', count: 2, amount_minor: 700_000, stamp_duty_minor: 500, collected_minor: 700_500 }],
    });

    // The drawer: float + the cash receipt with its stamp duty.
    expect(d.cash_session).toMatchObject({ cash_desk_id: a.cashDeskId, currency: 'MAD', opening_float_minor: 100_000, expected_minor: 300_500, movements: 1 });

    // Files created this month: one sold, three options.
    expect(d.files_month).toEqual({
      month: agencyDay(0).slice(0, 7),
      by_kind: [{ kind: 'umrah', currency: 'MAD', created: 4, confirmed: 1, amount_minor: 2 * ADULT_MINOR, quotes: 0, options: 3, cancelled: 0 }],
      totals: [{ currency: 'MAD', created: 4, confirmed: 1, amount_minor: 2 * ADULT_MINOR }],
    });

    // Owed: 35 400 − (5 000 + 2 000 + 3 000 + 1 500) = 23 900; late: 17 700 − 10 000 = 7 700.
    expect(d.balances).toEqual({
      totals: [{ currency: 'MAD', outstanding_minor: 2_390_000, files: 1, overdue_minor: 770_000, overdue_files: 1, owed_to_customers_minor: 0 }],
    });

    expect(d.options_expiring.count).toBe(1);
    expect(d.options_expiring.items).toHaveLength(1);
    expect(d.options_expiring.items[0]).toMatchObject({
      id: option.booking.id,
      ref: option.booking.ref,
      customer_name: 'Samira Tazi',
      departure_code: dep.departure.code,
      travellers: 1,
      seats_held: 1,
      total_minor: ADULT_MINOR,
      currency: 'MAD',
    });

    // 2 sold beds + 2 held by options that still run; the option whose time has passed holds nothing.
    expect(d.departures.count).toBe(1);
    expect(d.departures.items[0]).toMatchObject({
      id: dep.departure.id,
      code: dep.departure.code,
      departs_on: agencyDay(20),
      capacity: 45,
      pax_confirmed: 2,
      beds_confirmed: 2,
      beds_option_held: 2,
      seats_taken: 4,
      seats_left: 41,
      fill_rate_bp: 889,
      days_left: 20,
    });

    expect(d.papers).toEqual({
      documents_missing: 1,
      visas_not_submitted: 1,
      departures: [
        {
          departure_id: dep.departure.id,
          code: dep.departure.code,
          title: 'Omra test',
          title_ar: null,
          departs_on: agencyDay(20),
          documents_deadline: null,
          visa_deadline: agencyDay(5),
          travellers: 2,
          documents_missing: 1,
          travellers_missing_documents: 1,
          visas_not_submitted: 1,
          days_left: 20,
        },
      ],
    });

    // Paper in hand due within 7 days: the cheque (in 3 days) and the LCN (yesterday).
    expect(d.instruments_due.count).toBe(2);
    expect(d.instruments_due.totals).toEqual([{ currency: 'MAD', count: 2, amount_minor: 450_000 }]);
    expect(d.instruments_due.items.map((i: any) => [i.id, i.method, i.days_left])).toEqual([
      [lcn.id, 'lcn', -1],
      [cheque.id, 'cheque', 3],
    ]);

    expect(d.incidents).toEqual({ total: 2, open: 1, in_progress: 1, by_severity: { critical: 1, high: 0, medium: 0, low: 1 } });

    // The list: what the data says must be handled today.
    const todo = d.todo as any[];
    expect(d.todo_total).toBe(todo.length);
    const byKind = Object.fromEntries(todo.map((t) => [t.kind, t]));
    expect(Object.keys(byKind).sort()).toEqual(['instalment_overdue', 'option_expiring', 'paper_to_deposit', 'passport_expiring', 'visa_deadline_near']);
    expect(byKind.instalment_overdue).toMatchObject({
      source: 'computed',
      work_item_id: null,
      title: `Échéance en retard — dossier ${sold.booking.ref}`,
      entity_type: 'booking',
      entity_id: sold.booking.id,
      priority: 'high',
    });
    expect(byKind.instalment_overdue.detail).toContain('Khadija Amrani');
    expect(byKind.instalment_overdue.detail).toContain(formatMoney(770_000, 'MAD'));
    expect(byKind.option_expiring).toMatchObject({ title: `Option à confirmer — dossier ${option.booking.ref}`, entity_type: 'booking', entity_id: option.booking.id, priority: 'high' });
    expect(new Date(byKind.option_expiring.due_at).toISOString()).toBe(new Date(option.booking.option_expires_at).toISOString());
    expect(byKind.paper_to_deposit).toMatchObject({ title: `LCN à remettre en banque — reçu ${lcn.receipt_no}`, entity_type: 'payment', entity_id: lcn.id, priority: 'high' });
    expect(byKind.passport_expiring).toMatchObject({ title: 'Passeport à renouveler — Khadija Amrani', entity_type: 'person', entity_id: sold.travellers[0].person.id, priority: 'high' });
    expect(byKind.visa_deadline_near).toMatchObject({ title: `Visas à déposer — ${dep.departure.code}`, detail: expect.stringContaining('1 visa non déposé'), entity_type: 'departure', entity_id: dep.departure.id, priority: 'high' });
    for (const item of todo) expect(Object.keys(item).sort()).toEqual(['assigned_to', 'branch_id', 'detail', 'due_at', 'entity_id', 'entity_type', 'kind', 'priority', 'source', 'title', 'work_item_id']);

    // Reading the dashboard changes nothing.
    expect(await auditCount(a)).toBe(before);
  });

  it('merges the open to-do items into the list, most urgent first, and lets them replace the computed line', async () => {
    const colleague = await a.userWithRole('sales_agent');
    const ids = await a.tenant(async (db) => ({
      urgent: await raiseWorkItem(db, { kind: 'cheque_bounced', title: 'Chèque impayé — CHQ-0002', entity_type: 'payment', entity_id: cheque.id, branch_id: a.branchId, priority: 'urgent' }),
      mine: await raiseWorkItem(db, { kind: 'task', title: 'Rappeler le transporteur', branch_id: a.branchId, priority: 'low', assigned_to: a.ownerId, due_at: hoursFromNow(4) }),
      theirs: await raiseWorkItem(db, { kind: 'task', title: 'Tâche du collègue', branch_id: a.branchId, priority: 'urgent', assigned_to: colleague.userId }),
      aside: await raiseWorkItem(db, { kind: 'task', title: 'Tâche mise de côté', branch_id: a.branchId, priority: 'urgent' }),
      // The bookings module raises this one for the seller of the option: the computed line steps aside.
      optionItem: await raiseWorkItem(db, { kind: 'option_expiring', title: 'Option à confirmer', entity_type: 'booking', entity_id: option.booking.id, branch_id: a.branchId, assigned_to: colleague.userId, due_at: option.booking.option_expires_at }),
    }));
    expect((await a.api.post(`/work-items/${ids.aside}/snooze`, { until: hoursFromNow(24) })).status).toBe(200);

    const mine = (await a.api.get('/dashboard')).body;
    const titles = mine.todo.map((t: any) => t.title);
    expect(titles[0]).toBe('Chèque impayé — CHQ-0002');
    expect(mine.todo[0]).toMatchObject({ source: 'work_item', work_item_id: ids.urgent, kind: 'cheque_bounced', priority: 'urgent', assigned_to: null });
    expect(titles[titles.length - 1]).toBe('Rappeler le transporteur');
    expect(titles).not.toContain('Tâche du collègue');
    expect(titles).not.toContain('Tâche mise de côté');
    expect(mine.todo.some((t: any) => t.kind === 'option_expiring')).toBe(false);
    expect(mine.todo.map((t: any) => t.priority)).toEqual([...mine.todo.map((t: any) => t.priority)].sort((x: string, y: string) => rank(x) - rank(y)));
    expect(mine.todo_total).toBe(mine.todo.length);

    // The seller sees the option through the item assigned to them, once.
    const theirs = (await colleague.api.get('/dashboard')).body;
    const options = theirs.todo.filter((t: any) => t.kind === 'option_expiring');
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ source: 'work_item', work_item_id: ids.optionItem, assigned_to: colleague.userId });
    expect(theirs.todo.map((t: any) => t.title)).toContain('Tâche du collègue');
    // A seller reads payments, not the cheque register of a supervisor; they still see the unassigned cheque item of their branch.
    expect(theirs.todo.some((t: any) => t.work_item_id === ids.urgent)).toBe(true);

    // Once closed, the item leaves and the computed line comes back for as long as the option runs.
    expect((await colleague.api.post(`/work-items/${ids.optionItem}/done`)).status).toBe(200);
    const after = (await a.api.get('/dashboard')).body;
    expect(after.todo.filter((t: any) => t.kind === 'option_expiring')).toHaveLength(1);
    expect(after.todo.find((t: any) => t.kind === 'option_expiring')).toMatchObject({ source: 'computed', entity_id: option.booking.id });
  });

  it('shows each block only with the right that opens it', async () => {
    // Operations: no receipts, no cash desk.
    const ops = (await (await a.userWithRole('operations')).api.get('/dashboard')).body;
    for (const block of [...MONEY_BLOCKS, 'cash_session']) expect(ops, block).not.toHaveProperty(block);
    for (const block of ['files_month', 'options_expiring', 'departures', 'papers', 'incidents', 'todo']) expect(ops, block).toHaveProperty(block);
    // They count the month's files, without what the files add up to.
    expect(ops.files_month.by_kind).toEqual([{ kind: 'umrah', currency: 'MAD', created: 4, confirmed: 1, quotes: 0, options: 3, cancelled: 0 }]);
    expect(ops.files_month.totals).toEqual([{ currency: 'MAD', created: 4, confirmed: 1 }]);
    expect(ops.todo.some((t: any) => ['instalment_overdue', 'paper_to_deposit', 'cheque_bounced'].includes(t.kind))).toBe(false);
    expect(ops.todo.some((t: any) => t.kind === 'passport_expiring')).toBe(true);
    expect(ops.todo.some((t: any) => t.kind === 'visa_deadline_near')).toBe(true);

    // A cashier: money and their own drawer (none open: null, not absent), no visas, no incidents.
    const cashier = (await (await a.userWithRole('cashier')).api.get('/dashboard')).body;
    for (const block of [...MONEY_BLOCKS, 'files_month', 'options_expiring', 'departures']) expect(cashier, block).toHaveProperty(block);
    expect(cashier).toHaveProperty('cash_session', null);
    for (const block of ['papers', 'incidents']) expect(cashier, block).not.toHaveProperty(block);
    expect(cashier.receipts_today.totals[0].collected_minor).toBe(700_500);
    expect(cashier.files_month.totals).toEqual([{ currency: 'MAD', created: 4, confirmed: 1, amount_minor: 2 * ADULT_MINOR }]);
    expect(cashier.todo.some((t: any) => t.kind === 'visa_deadline_near')).toBe(false);
    expect(cashier.todo.some((t: any) => t.kind === 'paper_to_deposit')).toBe(true);

    // A guide: the trips, the papers, the incidents. No money, no customer register.
    const guide = (await (await a.userWithRole('guide')).api.get('/dashboard')).body;
    for (const block of [...MONEY_BLOCKS, 'cash_session']) expect(guide, block).not.toHaveProperty(block);
    for (const block of ['departures', 'papers', 'incidents', 'files_month']) expect(guide, block).toHaveProperty(block);
    expect(guide.todo.some((t: any) => ['passport_expiring', 'instalment_overdue', 'paper_to_deposit'].includes(t.kind))).toBe(false);

    // A person with no right at all still gets a dashboard: the day and an empty list.
    const none = await a.userWithRole('viewer');
    await a.tenant((db) => db.exec('DELETE FROM user_role WHERE user_id = $1', [none.userId]));
    const bare = await none.api.get('/dashboard');
    expect(bare.status).toBe(200);
    expect(Object.keys(bare.body).sort()).toEqual(['currency', 'day', 'timezone', 'todo', 'todo_total']);
    expect(bare.body.todo.every((t: any) => t.entity_type === null)).toBe(true);
  });

  it('keeps every figure inside the caller\'s branches', async () => {
    const fes = await addBranch(a, 'Agence Fès');
    const there = await makeBooking(a, dep, [{ first_name: 'Hamid', last_name: 'Fassi' }], { branch_id: fes.id });
    await addSchedule(a, there.booking.id, 1, agencyDay(-3), 600_000);
    await addPayment(a, { booking_id: there.booking.id, amount_minor: 250_000, method: 'card', branch_id: fes.id });
    await makeBooking(a, dep, [{}], { branch_id: fes.id, status: 'option', confirmed_at: null, option_expires_at: hoursFromNow(30) });

    const manager = await a.userWithRole('branch_manager', { branchId: fes.id });
    const d = (await manager.api.get('/dashboard')).body;
    expect(d.receipts_today.by_method).toEqual([{ currency: 'MAD', method: 'card', count: 1, amount_minor: 250_000, stamp_duty_minor: 0, collected_minor: 250_000 }]);
    expect(d.balances.totals).toEqual([{ currency: 'MAD', outstanding_minor: ADULT_MINOR - 250_000, files: 1, overdue_minor: 600_000, overdue_files: 1, owed_to_customers_minor: 0 }]);
    expect(d.files_month.totals).toEqual([{ currency: 'MAD', created: 2, confirmed: 1, amount_minor: ADULT_MINOR }]);
    expect(d.options_expiring.count).toBe(1);
    expect(d.options_expiring.items[0].branch_id).toBe(fes.id);
    expect(d.instruments_due).toEqual({ count: 0, totals: [], items: [] });
    // The departure belongs to no branch: it is shown, but its papers count only the travellers of the manager's files.
    expect(d.departures.count).toBe(1);
    expect(d.papers).toEqual({ documents_missing: 0, visas_not_submitted: 0, departures: [] });
    const kinds = d.todo.map((t: any) => t.kind);
    expect(kinds).toContain('instalment_overdue');
    expect(d.todo.find((t: any) => t.kind === 'instalment_overdue')).toMatchObject({ entity_id: there.booking.id, branch_id: fes.id, priority: 'normal' });
    expect(kinds).not.toContain('paper_to_deposit');
    expect(kinds).not.toContain('passport_expiring');
    expect(d.todo.every((t: any) => t.branch_id === null || t.branch_id === fes.id)).toBe(true);

    // The head office sees both branches.
    const all = (await a.api.get('/dashboard')).body;
    expect(all.receipts_today.totals[0].amount_minor).toBe(950_000);
    expect(all.balances.totals[0]).toMatchObject({ outstanding_minor: 2_390_000 + ADULT_MINOR - 250_000, files: 2, overdue_minor: 770_000 + 600_000, overdue_files: 2 });
  });

  it('shows another agency nothing of this one', async () => {
    const b = await makeAgency({ tradeName: 'Autre Agence' });
    const d = (await b.api.get('/dashboard')).body;
    expect(d.receipts_today).toEqual({ day: agencyDay(0), by_method: [], totals: [] });
    expect(d.balances).toEqual({ totals: [] });
    expect(d.cash_session).toBeNull();
    expect(d.files_month.by_kind).toEqual([]);
    expect(d.options_expiring).toEqual({ count: 0, items: [] });
    expect(d.departures).toEqual({ count: 0, items: [] });
    expect(d.papers).toEqual({ documents_missing: 0, visas_not_submitted: 0, departures: [] });
    expect(d.instruments_due).toEqual({ count: 0, totals: [], items: [] });
    expect(d.incidents).toEqual({ total: 0, open: 0, in_progress: 0, by_severity: { critical: 0, high: 0, medium: 0, low: 0 } });
    expect(d.todo).toEqual([]);
    expect(d.todo_total).toBe(0);
  });
});

function rank(priority: string): number {
  return ['urgent', 'high', 'normal', 'low'].indexOf(priority);
}
