// Visa module: the follow-up across departures (GET /visa-progress). One answer holds, for each departure being
// prepared or on the way, what the board of that departure says: counts, deadline, travellers without a case, chain.
import { describe, expect, it } from 'vitest';
import { localDate } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, makeClient, makeDeparture, type TestAgency } from './helpers';
import { casesOf, dayFrom, makeUmrahGroup, ok, type UmrahGroup, verifyAllDocuments } from './visa.fixtures';

const NO_CASE = { not_started: 0, documents_pending: 0, ready_to_submit: 0, submitted: 0, approved: 0, rejected: 0, cancelled: 0 };

/** The group synced, every mandatory document verified, and the three cases of the man, the woman and the boy. */
async function readyGroup(a: TestAgency, over: Record<string, unknown> = {}): Promise<UmrahGroup & { cases: [string, string, string] }> {
  const g = await makeUmrahGroup(a, over);
  ok(await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`));
  await verifyAllDocuments(a, [g.man.id, g.woman.id, g.boy.id]);
  const umrah = async (travellerId: string) => (await casesOf(a, travellerId)).find((c) => c.kind === 'umrah').id as string;
  return { ...g, cases: [await umrah(g.man.id), await umrah(g.woman.id), await umrah(g.boy.id)] };
}

/**
 * Three departures the visa desk follows, and three it does not:
 * - `late`  leaves in 20 days: an Umrah group without Nusuk contract, never synced, whose deadline passed two days ago;
 * - `tour`  leaves in 40 days: an organised trip, no deadline, no chain;
 * - `group` leaves in 60 days: an Umrah group with one visa approved, one request sent, one not started, deadline in 5 days;
 * - a draft, a completed trip and a cancelled one.
 */
async function season(a: TestAgency) {
  const today = await localDate(a);
  const group = await readyGroup(a, { title: 'Omra de printemps', title_ar: 'عمرة الربيع', visa_deadline: dayFrom(today, 5) });
  const depId = group.dep.departure.id;
  const [manCase, womanCase] = group.cases;
  const two = [manCase, womanCase];
  const bulk = async (body: Record<string, unknown>) => ok(await a.api.post(`/departures/${depId}/visas/bulk-status`, body));
  for (const to of ['documents_pending', 'ready_to_submit']) await bulk({ ids: two, to });
  await bulk({ ids: two, to: 'submitted', application_ref: 'GRP-7' });
  ok(await a.api.post(`/visa-cases/${manCase}/status`, { to: 'approved', visa_no: 'V-7001', issued_on: today, enter_by: dayFrom(group.dep.departure.departs_on, 10), max_stay_days: 90 }));

  const late = await makeUmrahGroup(a, { title: 'Omra de Chaâbane', nusuk_contract_id: null, departs_on: dayFrom(today, 20), returns_on: dayFrom(today, 34), visa_deadline: dayFrom(today, -2) });
  const tour = await makeDeparture(a, { kind: 'organised_tour', title: 'Istanbul en famille', destination_country: 'TR', departs_on: dayFrom(today, 40), returns_on: dayFrom(today, 47) });
  const draft = await makeDeparture(a, { status: 'draft', title: 'Omra en préparation' });
  const completed = await makeDeparture(a, { status: 'completed', title: 'Omra passée', departs_on: dayFrom(today, -30), returns_on: dayFrom(today, -16) });
  const cancelled = await makeDeparture(a, { status: 'cancelled', title: 'Omra annulée' });
  return { today, group, late, tour, draft, completed, cancelled };
}

const progress = async (a: TestAgency, query = '', api = a.api) => ok(await api.get(`/visa-progress${query}`));
const ids = (answer: any): string[] => answer.items.map((item: any) => item.departure.id);

describe('visa progress across departures', () => {
  it('answers each followed departure with its counts, its deadline and its chain, the nearest first', async () => {
    const a = await makeAgency();
    const s = await season(a);
    const answer = await progress(a);
    expect(answer.total).toBe(3);
    expect(answer.today).toBe(s.today);
    expect(ids(answer)).toEqual([s.late.dep.departure.id, s.tour.departure.id, s.group.dep.departure.id]);
    const [late, tour, group] = answer.items;

    // Never synced and without contract: no case yet, three travellers waiting for one, a broken chain, a deadline passed.
    expect(late).toEqual({
      departure: {
        id: s.late.dep.departure.id, code: s.late.dep.departure.code, title: 'Omra de Chaâbane', title_ar: null, kind: 'umrah', status: 'open',
        departs_on: dayFrom(s.today, 20), returns_on: dayFrom(s.today, 34), visa_deadline: dayFrom(s.today, -2), days_to_visa_deadline: -2,
      },
      counts: NO_CASE, total: 0, not_submitted: 0, travellers_without_case: 3,
      chain: { ok: false, missing: ['nusuk_contract_missing'] },
    });

    // An organised trip has no chain, and here no deadline.
    expect(tour).toEqual({
      departure: {
        id: s.tour.departure.id, code: s.tour.departure.code, title: 'Istanbul en famille', title_ar: null, kind: 'organised_tour', status: 'open',
        departs_on: dayFrom(s.today, 40), returns_on: dayFrom(s.today, 47), visa_deadline: null, days_to_visa_deadline: null,
      },
      counts: NO_CASE, total: 0, not_submitted: 0, travellers_without_case: 0,
      chain: null,
    });

    expect(group.departure).toMatchObject({ title: 'Omra de printemps', title_ar: 'عمرة الربيع', visa_deadline: dayFrom(s.today, 5), days_to_visa_deadline: 5 });
    expect(group.counts).toEqual({ ...NO_CASE, not_started: 1, submitted: 1, approved: 1 });
    expect(group).toMatchObject({ total: 3, not_submitted: 1, travellers_without_case: 0, chain: { ok: true, missing: [] } });
  });

  it('says for each departure what the board of that departure says', async () => {
    const a = await makeAgency();
    await season(a);
    const answer = await progress(a);
    for (const line of answer.items) {
      const board = ok(await a.api.get(`/departures/${line.departure.id}/visas`));
      expect(line.departure, line.departure.title).toMatchObject(board.departure);
      expect(line.counts, line.departure.title).toEqual(board.counts);
      expect([line.total, line.not_submitted, line.travellers_without_case], line.departure.title).toEqual([board.total, board.not_submitted, board.travellers_without_case]);
      expect(line.chain, line.departure.title).toEqual(board.chain ? { ok: board.chain.ok, missing: board.chain.missing } : null);
    }
  });

  it('filters by kind, status, departure day and text, and pages', async () => {
    const a = await makeAgency();
    const s = await season(a);
    const [late, tour, group] = [s.late.dep.departure.id, s.tour.departure.id, s.group.dep.departure.id];

    expect(ids(await progress(a, '?kind=umrah'))).toEqual([late, group]);
    expect(ids(await progress(a, '?kind=organised_tour'))).toEqual([tour]);

    // Without a status: on sale, closed to sales, or on the way. The others are answered when asked for.
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'closed' WHERE id = $1`, [late]));
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'departed' WHERE id = $1`, [tour]));
    expect(ids(await progress(a))).toEqual([late, tour, group]);
    expect(ids(await progress(a, '?status=open'))).toEqual([group]);
    expect(ids(await progress(a, '?status=closed,departed'))).toEqual([late, tour]);
    const others = await progress(a, '?status=draft,completed,cancelled');
    expect(others.total).toBe(3);
    expect(ids(others)[0]).toBe(s.completed.departure.id);
    expect([...ids(others)].sort()).toEqual([s.draft.departure.id, s.completed.departure.id, s.cancelled.departure.id].sort());
    expect(ids(await progress(a, '?status=cancelled&kind=organised_tour'))).toEqual([]);

    expect(ids(await progress(a, `?from=${dayFrom(s.today, 30)}`))).toEqual([tour, group]);
    expect(ids(await progress(a, `?to=${dayFrom(s.today, 30)}`))).toEqual([late]);
    expect(ids(await progress(a, `?from=${dayFrom(s.today, 20)}&to=${dayFrom(s.today, 40)}`))).toEqual([late, tour]);

    expect(ids(await progress(a, '?q=ISTANBUL'))).toEqual([tour]);
    expect(ids(await progress(a, `?q=${encodeURIComponent(s.group.dep.departure.code.toLowerCase())}`))).toEqual([group]);
    expect(ids(await progress(a, `?q=${encodeURIComponent('الربيع')}`))).toEqual([group]);
    expect(ids(await progress(a, '?q=printemps'))).toEqual([group]);
    expect(ids(await progress(a, '?q=cha%C3%A2bane'))).toEqual([late]);
    expect(await progress(a, '?q=100%25')).toEqual({ items: [], total: 0, today: s.today });

    const page = await progress(a, '?limit=1&offset=1');
    expect(ids(page)).toEqual([tour]);
    expect(page.total).toBe(3);

    for (const bad of ['?kind=cruise', '?status=sold', '?status=open,sold', '?from=2026-02-30', `?from=${dayFrom(s.today, 9)}&to=${dayFrom(s.today, 8)}`, '?limit=0']) {
      expect(refusal(await a.api.get(`/visa-progress${bad}`)), bad).toEqual([400, 'validation']);
    }
  });

  it('is for whoever may read visas, inside one agency and its branches', async () => {
    const a = await makeAgency();
    const s = await season(a);
    const [late, tour, group] = [s.late.dep.departure.id, s.tour.departure.id, s.group.dep.departure.id];

    // A sales agent reads visas but not the departures module: the follow-up does not depend on it.
    const reader = await a.userWithRole('sales_agent');
    expect(ids(await progress(a, '', reader.api))).toEqual([late, tour, group]);
    const cashier = await a.userWithRole('cashier');
    expect(refusal(await cashier.api.get('/visa-progress'))).toEqual([403, 'forbidden']);
    expect((await makeClient(a.app).get('/visa-progress')).status).toBe(401);

    const b = await makeAgency();
    expect(await progress(b)).toEqual({ items: [], total: 0, today: s.today });

    // A departure kept by one branch is not shown to someone limited to another; one shared by all branches is.
    const elsewhere = await a.tenant((db) => db.insert('branch', { name: 'Agence Tanger', code: 'TNG' }));
    await a.tenant((db) => db.exec('UPDATE departure SET branch_id = $2 WHERE id = $1', [late, a.branchId]));
    const tangier = await a.userWithRole('operations', { branchId: elsewhere.id });
    const seen = await progress(a, '', tangier.api);
    expect(ids(seen)).toEqual([tour, group]);
    expect(seen.total).toBe(2);
    const headOffice = await a.userWithRole('operations', { branchId: a.branchId });
    expect(ids(await progress(a, '', headOffice.api))).toEqual([late, tour, group]);
  });
});
