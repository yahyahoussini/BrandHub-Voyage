// What is to settle, one line per beneficiary, direction and currency (GET /commission-entries/due), and the statement
// drawn up from one such line (POST /commission-settlements with a currency). The sums are checked to the centime in an
// agency of its own, so nothing left by another test can move them.
import { beforeAll, describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeClient, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { auditActions, makeFreeBooking, makeSupplier, payBooking, refusal } from './finance.fixtures';

const ADULT = 1_770_000;
const FIVE_PERCENT = 88_500;

let a: TestAgency;
let dep: TestDeparture;
let ali: any;
let zineb: any;
let naima: any;
let seller: { api: any; userId: string };
let airline: any;
let zinebMainEntry: any;

async function partner(name: string): Promise<any> {
  const res = await a.api.post('/partners', { kind: 'mandoub', name, default_rate_bp: 500 });
  expect(res.status).toBe(200);
  return res.body;
}

async function recompute(bookingId: string): Promise<any> {
  const res = await a.api.post(`/bookings/${bookingId}/commissions/recompute`);
  expect(res.status).toBe(200);
  return res.body;
}

/** A file of `pax` adults brought by the partner, paid in full: its commission (5 % of the sale) is earned. */
async function earnedFile(partnerId: string, pax = 1, over: Record<string, unknown> = {}): Promise<{ bookingId: string; travellers: any[]; entry: any }> {
  const { booking, travellers } = await makeBooking(a, dep, Array.from({ length: pax }, () => ({})), { partner_id: partnerId, ...over });
  await payBooking(a, booking.id, booking.total_minor);
  const entry = (await recompute(booking.id)).items[0];
  expect(entry).toMatchObject({ status: 'earned', amount_minor: pax * FIVE_PERCENT });
  return { bookingId: booking.id, travellers, entry };
}

async function due(query = '', api = a.api): Promise<any> {
  const res = await api.get(`/commission-entries/due${query}`);
  expect(res.status).toBe(200);
  return res.body;
}

/** A line as the screen shows it: who, which way, in what money, how many files and commissions, and the three sums. */
function line(item: any): unknown[] {
  return [item.earner_kind, item.earner_name, item.direction, item.currency, item.files, item.entries, item.earned_minor, item.deductions_minor, item.due_minor];
}

beforeAll(async () => {
  a = await makeAgency();
  dep = await makeDeparture(a);

  // Hajj Ali: two files paid in full (one and two travellers): 265 500 earned.
  ali = await partner('Hajj Ali Bennani');
  await earnedFile(ali.id, 1);
  await earnedFile(ali.id, 2);

  // Hajja Zineb: one file paid in full, one the customer has not paid yet (its commission waits, it is not due).
  zineb = await partner('Hajja Zineb Alaoui');
  zinebMainEntry = (await earnedFile(zineb.id, 1)).entry;
  const unpaid = await makeBooking(a, dep, [{}], { partner_id: zineb.id });
  expect((await recompute(unpaid.booking.id)).items[0].status).toBe('pending');

  // Hajja Naima was paid for two travellers, then one of them cancelled: she owes 88 500 back and has nothing earned.
  naima = await partner('Hajja Naima Kettani');
  const file = await earnedFile(naima.id, 2);
  const first = await a.api.post('/commission-settlements', { partner_id: naima.id });
  expect(first.status).toBe(200);
  expect((await a.api.post(`/commission-settlements/${first.body.id}/pay`, { method: 'transfer', reference: 'VIR-4410' })).status).toBe(200);
  await a.tenant(async (db) => {
    await db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [file.travellers[1].id]);
    await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE traveller_id = $1`, [file.travellers[1].id]);
    await db.exec('UPDATE booking SET total_minor = $2 WHERE id = $1', [file.bookingId, ADULT]);
  });
  expect((await recompute(file.bookingId)).items.find((e: any) => e.is_deduction)).toMatchObject({ amount_minor: FIVE_PERCENT, settlement_id: null });

  // A seller's bonus to pay (15 000) and an airline's commission to collect (7 % of a 5 000 ticket: 35 000 centimes).
  airline = await makeSupplier(a, { kind: 'airline', name: 'Atlas Test Airlines' });
  seller = await a.userWithRole('sales_agent');
  expect((await a.api.post('/commission-rules', { name: 'Compagnie 7 %', direction: 'receivable', supplier_id: airline.id, basis: 'percent_of_sale', rate_bp: 700 })).status).toBe(200);
  expect((await a.api.post('/commission-rules', { name: 'Prime vendeur', user_id: seller.userId, basis: 'fixed_per_booking', fixed_minor: 15_000 })).status).toBe(200);
  const ticket = await makeFreeBooking(a, [{ kind: 'flight', total_minor: 500_000, cost_minor: 450_000, supplier_id: airline.id }], { sales_user_id: seller.userId });
  await payBooking(a, ticket.id, 500_000);
  expect((await recompute(ticket.id)).items.map((e: any) => [e.direction, e.status, e.amount_minor]).sort()).toEqual([['payable', 'earned', 15_000], ['receivable', 'earned', 35_000]]);
});

describe('commissions due — one line per beneficiary', () => {
  it('adds up what waits: what the agency pays first, the largest sum on top, and what is owed back last', async () => {
    const list = await due();
    expect(list.total).toBe(5);
    expect(list.items.map(line)).toEqual([
      ['partner', 'Hajj Ali Bennani', 'payable', 'MAD', 2, 2, 265_500, 0, 265_500],
      ['partner', 'Hajja Zineb Alaoui', 'payable', 'MAD', 1, 1, 88_500, 0, 88_500],
      ['user', 'Test sales_agent', 'payable', 'MAD', 1, 1, 15_000, 0, 15_000],
      ['partner', 'Hajja Naima Kettani', 'payable', 'MAD', 1, 0, 0, 88_500, -88_500],
      ['supplier', 'Atlas Test Airlines', 'receivable', 'MAD', 1, 1, 35_000, 0, 35_000],
    ]);
    expect(list.items.map((item: any) => item.earner_id)).toEqual([ali.id, zineb.id, seller.userId, naima.id, airline.id]);

    // The totals are what changes hands: Hajja Naima's line waits until she earns more, it does not lower the others.
    expect(list.totals).toEqual([
      { direction: 'payable', currency: 'MAD', beneficiaries: 3, due_minor: 369_000 },
      { direction: 'receivable', currency: 'MAD', beneficiaries: 1, due_minor: 35_000 },
    ]);

    // The same commissions as the detailed list of what the next statements would take.
    const detail = (await a.api.get('/commission-entries?settleable=true&limit=500')).body;
    expect(detail.total).toBe(6);
    const earned = detail.items.filter((e: any) => !e.is_deduction).reduce((sum: number, e: any) => sum + e.amount_minor, 0);
    expect(earned).toBe(265_500 + 88_500 + 15_000 + 35_000);
  });

  it('filters by direction, by name and by currency; the totals cover every line found, not the page', async () => {
    const collect = await due('?direction=receivable');
    expect(collect.items.map((item: any) => item.earner_name)).toEqual(['Atlas Test Airlines']);
    expect(collect.totals).toEqual([{ direction: 'receivable', currency: 'MAD', beneficiaries: 1, due_minor: 35_000 }]);

    const hajjas = await due('?q=hajja');
    expect(hajjas.items.map((item: any) => item.earner_name)).toEqual(['Hajja Zineb Alaoui', 'Hajja Naima Kettani']);
    expect(hajjas.total).toBe(2);
    expect(hajjas.totals).toEqual([{ direction: 'payable', currency: 'MAD', beneficiaries: 1, due_minor: 88_500 }]);
    expect((await due('?q=ATLAS%20test')).total).toBe(1);
    expect((await due('?q=test%20sales')).items.map((item: any) => item.earner_kind)).toEqual(['user']);
    expect((await due('?q=100%25')).total).toBe(0);

    expect(await due('?currency=EUR')).toEqual({ items: [], total: 0, totals: [] });
    expect((await due('?currency=MAD')).total).toBe(5);

    const page = await due('?limit=2&offset=1');
    expect(page.items.map((item: any) => item.earner_name)).toEqual(['Hajja Zineb Alaoui', 'Test sales_agent']);
    expect(page.total).toBe(5);
    expect(page.totals).toEqual([
      { direction: 'payable', currency: 'MAD', beneficiaries: 3, due_minor: 369_000 },
      { direction: 'receivable', currency: 'MAD', beneficiaries: 1, due_minor: 35_000 },
    ]);

    expect(refusal(await a.api.get('/commission-entries/due?currency=mad'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/commission-entries/due?direction=both'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/commission-entries/due?limit=0'))).toEqual([400, 'validation']);
  });

  it('a beneficiary owed in two currencies has a line and a statement per currency', async () => {
    // Hajj Ali also brought a ticket sold in euros: 5 % of 2 000 €.
    const ticket = await makeFreeBooking(a, [{ kind: 'flight', total_minor: 200_000 }], { partner_id: ali.id, currency: 'EUR' });
    await payBooking(a, ticket.id, 200_000, { currency: 'EUR' });
    const inEuros = (await recompute(ticket.id)).items[0];
    expect(inEuros).toMatchObject({ status: 'earned', amount_minor: 10_000, partner_id: ali.id });

    const both = await due('?q=ali%20bennani');
    expect(both.items.map(line)).toEqual([
      ['partner', 'Hajj Ali Bennani', 'payable', 'MAD', 2, 2, 265_500, 0, 265_500],
      ['partner', 'Hajj Ali Bennani', 'payable', 'EUR', 1, 1, 10_000, 0, 10_000],
    ]);
    expect(both.totals).toEqual([
      { direction: 'payable', currency: 'EUR', beneficiaries: 1, due_minor: 10_000 },
      { direction: 'payable', currency: 'MAD', beneficiaries: 1, due_minor: 265_500 },
    ]);
    expect((await due('?currency=EUR')).items.map(line)).toEqual([['partner', 'Hajj Ali Bennani', 'payable', 'EUR', 1, 1, 10_000, 0, 10_000]]);

    // Without a currency the statement would mix two moneys: refused, with the currencies to choose from.
    const mixed = await a.api.post('/commission-settlements', { partner_id: ali.id });
    expect(refusal(mixed)).toEqual([422, 'mixed_currencies']);
    expect([...mixed.body.error.details.currencies].sort()).toEqual(['EUR', 'MAD']);
    // A list of commissions already says which ones: a currency beside it is refused, not silently ignored.
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: ali.id, entry_ids: [inEuros.id], currency: 'EUR' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: ali.id, currency: 'eur' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: ali.id, currency: 'USD' }))).toEqual([422, 'nothing_to_settle']);

    const euros = await a.api.post('/commission-settlements', { partner_id: ali.id, currency: 'EUR' });
    expect(euros.status).toBe(200);
    expect(euros.body).toMatchObject({ status: 'draft', currency: 'EUR', total_minor: 10_000, earned_minor: 10_000, deductions_minor: 0, entries_count: 1 });
    expect(euros.body.entries.map((e: any) => e.id)).toEqual([inEuros.id]);
    expect(await auditActions(a, euros.body.id)).toEqual(['commission_settlement.created']);
    expect((await due('?q=ali%20bennani')).items.map(line)).toEqual([['partner', 'Hajj Ali Bennani', 'payable', 'MAD', 2, 2, 265_500, 0, 265_500]]);

    // The dirham line gives the statement it showed; then nothing is left to settle for him.
    const dirhams = await a.api.post('/commission-settlements', { partner_id: ali.id, currency: 'MAD' });
    expect(dirhams.status).toBe(200);
    expect(dirhams.body).toMatchObject({ currency: 'MAD', total_minor: 265_500, earned_minor: 265_500, entries_count: 2 });
    expect(await due('?q=ali%20bennani')).toEqual({ items: [], total: 0, totals: [] });
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: ali.id, currency: 'MAD' }))).toEqual([422, 'nothing_to_settle']);

    // A draft that is cancelled gives its commissions back to the list.
    expect((await a.api.post(`/commission-settlements/${dirhams.body.id}/void`, { reason: 'Relevé établi trop tôt' })).status).toBe(200);
    expect((await due('?q=ali%20bennani')).items.map(line)).toEqual([['partner', 'Hajj Ali Bennani', 'payable', 'MAD', 2, 2, 265_500, 0, 265_500]]);
  });

  it('what is owed back follows its own currency: it is never taken off a statement in another money', async () => {
    // Hajja Naima owes dirhams and has earned nothing: no statement in euros, and none in dirhams until she earns more.
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: naima.id, currency: 'EUR' }))).toEqual([422, 'nothing_to_settle']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: naima.id, currency: 'MAD' }))).toEqual([422, 'negative_total']);

    // She brings three travellers: the line turns positive, and the statement takes back what she owed.
    await earnedFile(naima.id, 3);
    expect((await due('?q=naima')).items.map(line)).toEqual([['partner', 'Hajja Naima Kettani', 'payable', 'MAD', 2, 1, 265_500, 88_500, 177_000]]);
    const statement = await a.api.post('/commission-settlements', { partner_id: naima.id, currency: 'MAD' });
    expect(statement.status).toBe(200);
    expect(statement.body).toMatchObject({ earned_minor: 265_500, deductions_minor: 88_500, total_minor: 177_000, entries_count: 2 });
    expect((await due('?q=naima')).total).toBe(0);
  });

  it('limits a branch user to the files of their branches, on the list and on the statement', async () => {
    const fes = await a.tenant((db) => db.insert('branch', { code: 'FES', name: 'Agence Fès', city: 'Fès' }));
    const inFes = await earnedFile(zineb.id, 1, { branch_id: fes.id });
    const accountant = await a.userWithRole('accountant', { branchId: fes.id });

    // The owner sees both of Hajja Zineb's files; the accountant of Fès sees the one of Fès, and nobody else's line.
    expect((await due('?q=zineb')).items.map(line)).toEqual([['partner', 'Hajja Zineb Alaoui', 'payable', 'MAD', 2, 2, 177_000, 0, 177_000]]);
    const theirs = await due('', accountant.api);
    expect(theirs.items.map(line)).toEqual([['partner', 'Hajja Zineb Alaoui', 'payable', 'MAD', 1, 1, 88_500, 0, 88_500]]);
    expect(theirs.total).toBe(1);
    expect(theirs.totals).toEqual([{ direction: 'payable', currency: 'MAD', beneficiaries: 1, due_minor: 88_500 }]);

    // A commission of another branch reads as missing; the seller's bonus of the head office is not theirs to settle.
    const foreign = await accountant.api.post('/commission-settlements', { partner_id: zineb.id, entry_ids: [zinebMainEntry.id] });
    expect(refusal(foreign)).toEqual([422, 'entry_not_settleable']);
    expect(foreign.body.error.details.missing).toEqual([zinebMainEntry.id]);
    expect(refusal(await accountant.api.post('/commission-settlements', { user_id: seller.userId }))).toEqual([422, 'nothing_to_settle']);

    // Their statement holds what their line showed, and the head office file keeps waiting for someone who sees it.
    const statement = await accountant.api.post('/commission-settlements', { partner_id: zineb.id, currency: 'MAD' });
    expect(statement.status).toBe(200);
    expect(statement.body).toMatchObject({ total_minor: 88_500, entries_count: 1, created_by: accountant.userId });
    expect(statement.body.entries.map((e: any) => e.id)).toEqual([inFes.entry.id]);
    expect((await due('', accountant.api)).total).toBe(0);
    expect((await due('?q=zineb')).items.map(line)).toEqual([['partner', 'Hajja Zineb Alaoui', 'payable', 'MAD', 1, 1, 88_500, 0, 88_500]]);
  });

  it('permissions: the list needs a commissions right, and stays inside the agency', async () => {
    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get('/commission-entries/due')).status).toBe(200);
    expect(refusal(await seller.api.get('/commission-entries/due'))).toEqual([403, 'forbidden']);
    expect((await makeClient(a.app).get('/commission-entries/due')).status).toBe(401);

    const other = await makeAgency();
    expect((await other.api.get('/commission-entries/due')).body).toEqual({ items: [], total: 0, totals: [] });
  });
});
