// The demo seed drives the finished modules together through the real API. This file runs it once on the test
// database and then checks what an agency would notice if two modules disagreed: counts per area, what every file
// owes, what every drawer should hold, seats left, and that running the seed again touches nothing.
import { beforeAll, describe, expect, it } from 'vitest';
import { type Db, withOwner, withTenant } from '../src/core/db';
import { KeyRing, SeedRefusal, signIn as seedSignIn } from '../src/seed/client';
import { DEMO_OWNER_EMAIL, DEMO_SLUG, seedDemo } from '../src/seed/demo';
import { type Client, TEST_PASSWORD, getApp, signIn } from './helpers';

const firstRun: string[] = [];
let agencyId = '';
let ownerPassword = '';
let owner: Client;
let firstMe: any;
let firstRefusal: { status: number; body: any };

const tenant = <T>(fn: (db: Db) => Promise<T>): Promise<T> => withTenant(agencyId, null, fn);

async function countBy(table: string, column: string): Promise<Record<string, number>> {
  const rows = await tenant((db) => db.query<{ key: string; n: number }>(`SELECT ${column}::text AS key, count(*)::int AS n FROM ${table} GROUP BY 1`));
  return Object.fromEntries(rows.map((r) => [r.key, r.n]));
}

async function count(table: string, where = 'true'): Promise<number> {
  return (await tenant((db) => db.scalar<number>(`SELECT count(*)::int FROM ${table} WHERE ${where}`))) ?? 0;
}

/** Every row the demo agency owns, table by table: how many, and a digest of their whole content. */
async function fingerprint(): Promise<Record<string, string>> {
  return withOwner(async (db) => {
    const tables = await db.query<{ table_name: string }>(
      `SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND c.column_name = 'agency_id' AND t.table_type = 'BASE TABLE' ORDER BY c.table_name`,
    );
    const out: Record<string, string> = {};
    for (const { table_name } of tables) {
      const row = await db.one<{ n: number; digest: string }>(
        `SELECT count(*)::int AS n, coalesce(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '') AS digest FROM "${table_name}" t WHERE t.agency_id = $1`,
        [agencyId],
      );
      out[table_name] = `${row.n}:${row.digest}`;
    }
    const agency = await db.one<{ digest: string }>('SELECT md5(a::text) AS digest FROM agency a WHERE a.id = $1', [agencyId]);
    out.agency = `1:${agency.digest}`;
    const logins = await db.scalar<number>('SELECT count(*)::int FROM login_attempt WHERE email LIKE $1', ['%@al-manar.example.test']);
    out.login_attempt = String(logins);
    return out;
  });
}

beforeAll(async () => {
  await seedDemo((line) => firstRun.push(line));
  agencyId = (await withOwner((db) => db.one<{ id: string }>('SELECT id FROM agency WHERE slug = $1', [DEMO_SLUG]))).id;
  ownerPassword = (firstRun.find((l) => l.startsWith('Mot de passe à usage unique : ')) ?? '').replace('Mot de passe à usage unique : ', '');
  owner = await signIn(await getApp(), DEMO_OWNER_EMAIL, ownerPassword);
  firstMe = (await owner.get('/auth/me')).body;
  firstRefusal = await owner.get('/persons');
  // Like a real owner, replace the one-time password before working; the session stays open.
  const changed = await owner.post('/auth/change-password', { current_password: ownerPassword, new_password: TEST_PASSWORD });
  if (changed.status !== 200) throw new Error(`owner password not changed: ${changed.status} ${JSON.stringify(changed.body)}`);
}, 300_000);

describe('demo seed', () => {
  it('finishes, prints a summary per area and the owner’s one-time password once', async () => {
    for (const area of ['Agence :', 'Catalogue :', 'Départs :', 'Clients :', 'Dossiers :', 'Argent :', 'Après-vente :', 'Terminé :']) {
      expect(firstRun.filter((l) => l.startsWith(area)), area).toHaveLength(1);
    }
    expect(firstRun.filter((l) => l.includes(DEMO_OWNER_EMAIL))).toHaveLength(1);
    expect(firstRun.filter((l) => l.startsWith('Mot de passe à usage unique : '))).toHaveLength(1);
    expect(firstRun.length).toBeLessThanOrEqual(14);

    // The printed password is the owner's, and the account must change it at first sign-in.
    expect(firstMe.user.email).toBe(DEMO_OWNER_EMAIL);
    expect(firstMe.user.must_change_password).toBe(true);
    expect(firstMe.agency.slug).toBe(DEMO_SLUG);
    expect(firstMe.agency.trade_name).toBe('Al Manar Voyages (démonstration)');
    // Until then nothing else answers; afterwards the hold is gone.
    expect(firstRefusal.status).toBe(403);
    expect(firstRefusal.body.error.code).toBe('password_change_required');
    expect((await owner.get('/auth/me')).body.user.must_change_password).toBe(false);
  });

  it('fills the agency and its catalogue', async () => {
    const branches = await tenant((db) => db.query('SELECT code, city, is_head_office FROM branch ORDER BY is_head_office DESC'));
    expect(branches).toEqual([
      { code: 'SIEGE', city: 'Casablanca', is_head_office: true },
      { code: 'RABAT', city: 'Rabat', is_head_office: false },
    ]);
    const roles = await tenant((db) => db.query<{ code: string }>('SELECT r.code FROM user_role ur JOIN role r ON r.id = ur.role_id ORDER BY r.code'));
    expect(roles.map((r) => r.code)).toEqual(['accountant', 'branch_manager', 'cashier', 'owner', 'sales_agent']);
    expect(await count('app_user', 'is_active')).toBe(5);

    expect(await countBy('supplier', 'kind')).toEqual({ airline: 1, saudi_umrah_company: 1, hotel: 3, dmc: 1, transport: 1 });
    expect(await countBy('hotel', 'city')).toEqual({ Makkah: 2, Madinah: 1, Istanbul: 1 });
    expect(await count('service_catalog')).toBe(9);
    expect(await countBy('supplier_contract', 'kind')).toEqual({ nusuk_agent: 1 });
  });

  it('builds three departures with their tiers, stays, flights, prices, extras, rooms and staff', async () => {
    const departures = await tenant((db) =>
      db.query(
        `SELECT d.code, d.kind, d.status, d.departs_on - (now() AT TIME ZONE a.timezone)::date AS days_out, d.returns_on - d.departs_on AS nights, d.nusuk_contract_id IS NOT NULL AS has_contract,
                (SELECT count(*)::int FROM departure_tier x WHERE x.departure_id = d.id) AS tiers,
                (SELECT count(*)::int FROM departure_stay x WHERE x.departure_id = d.id) AS stays,
                (SELECT count(*)::int FROM departure_flight x WHERE x.departure_id = d.id) AS flights,
                (SELECT count(*)::int FROM departure_price x WHERE x.departure_id = d.id) AS prices,
                (SELECT count(*)::int FROM departure_extra x WHERE x.departure_id = d.id) AS extras,
                (SELECT count(*)::int FROM departure_room_inventory x JOIN departure_stay s ON s.id = x.stay_id WHERE s.departure_id = d.id) AS room_lines,
                (SELECT count(*)::int FROM departure_staff x WHERE x.departure_id = d.id) AS staff
         FROM departure d JOIN agency a ON a.id = d.agency_id ORDER BY d.code`,
      ),
    );
    expect(departures).toEqual([
      { code: 'IST-DEMO-01', kind: 'organised_tour', status: 'open', days_out: 35, nights: 7, has_contract: false, tiers: 1, stays: 1, flights: 2, prices: 7, extras: 2, room_lines: 3, staff: 2 },
      { code: 'OMRA-DEMO-01', kind: 'umrah', status: 'open', days_out: 70, nights: 14, has_contract: true, tiers: 2, stays: 3, flights: 2, prices: 18, extras: 4, room_lines: 11, staff: 3 },
      { code: 'OMRA-DEMO-02', kind: 'umrah', status: 'draft', days_out: 147, nights: 14, has_contract: true, tiers: 2, stays: 3, flights: 2, prices: 18, extras: 4, room_lines: 11, staff: 3 },
    ]);

    // The open departures are complete for the departures module too: nothing is missing from their checklist.
    for (const code of ['OMRA-DEMO-01', 'IST-DEMO-01']) {
      const list = await owner.get(`/departures?q=${code}`);
      const detail = await owner.get(`/departures/${list.body.items[0].id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.readiness.items.filter((i: any) => !i.ok).map((i: any) => i.code), code).toEqual([]);
      expect(detail.body.readiness.complete, code).toBe(true);
    }
  });

  it('records about forty persons with families, passports, organisations and prospects', async () => {
    expect(await count('person')).toBe(40);
    expect(await count('person_relation')).toBe(46);
    expect(await countBy('person_relation', 'relation')).toMatchObject({ spouse: 14, parent: 13, child: 13, sibling: 4, mahram: 1, ward: 1 });
    expect(await countBy('person_document', 'kind')).toEqual({ passport: 38, family_book: 1, vaccination: 2 });
    expect(await count('person', `NOT EXISTS (SELECT 1 FROM person_document d WHERE d.person_id = person.id AND d.kind = 'passport')`)).toBe(2);
    expect(await count('person_document', `kind = 'passport' AND expires_on < current_date + 180`)).toBe(3);
    expect(await countBy('organisation', 'kind')).toEqual({ company: 1, association: 1 });
    // The walk-in converted to a customer is won by her visa file, made from the lead.
    expect(await countBy('lead', 'status')).toEqual({ new: 1, contacted: 1, quoted: 1, won: 2, lost: 1 });
    // Fictional contact details only.
    expect(await count('person', `email IS NOT NULL AND email NOT LIKE '%@example.test'`)).toBe(0);
    expect(await count('person', `phone IS NOT NULL AND phone !~ '^\\+2126000000[0-9]{2}$'`)).toBe(0);
  });

  it('opens fifteen files across the five kinds of sale and every state', async () => {
    expect(await countBy('booking', 'kind')).toEqual({ umrah: 7, organised_tour: 3, alacarte: 2, single_service: 1, umrah_service: 2 });
    expect(await countBy('booking', 'status')).toEqual({ quote: 2, option: 2, confirmed: 8, cancelled: 2, completed: 1 });
    expect(await count('booking', `status = 'cancelled' AND cancellation_fee_minor > 0`)).toBe(1);
    expect(await count('booking', `branch_id = (SELECT id FROM branch WHERE code = 'RABAT')`)).toBe(3);
    expect(await count('booking_traveller')).toBe(39);
    expect(await count('booking_traveller', `status <> 'active'`)).toBe(1 + 1 + 1);
    expect(await count('ticket')).toBe(1);
    // A sold seat is a confirmed line; a trip that took place has no supplier answer left open.
    expect(await count('booking_line l JOIN booking b ON b.id = l.booking_id', `b.kind IN ('umrah', 'organised_tour') AND b.status = 'confirmed' AND l.status = 'pending'`)).toBe(0);
    expect(await count('booking_line l JOIN booking b ON b.id = l.booking_id', `b.status = 'completed' AND l.status <> 'confirmed'`)).toBe(0);
    expect(await count('booking_line l JOIN booking b ON b.id = l.booking_id', `b.kind = 'umrah_service' AND b.status = 'confirmed' AND l.status = 'pending'`)).toBe(2);
    expect(await count('booking_line', `status = 'ticketed'`)).toBe(1);
    // The prospect who bought points to the file, and the file points back.
    expect(await count('lead l JOIN booking b ON b.id = l.booking_id', `l.status = 'won' AND b.lead_id = l.id AND b.status = 'confirmed'`)).toBe(1);
    expect(await countBy('contract_document', 'kind')).toEqual({ contract: 1, quote: 2 });

    // What the customer file says about a traveller reaches the booking file: a missing passport and one that expires too early.
    const list = await owner.get('/bookings?limit=100');
    expect(list.body.total).toBe(15);
    const warnings: Record<string, number> = {};
    for (const item of list.body.items) {
      const file = await owner.get(`/bookings/${item.id}`);
      expect(file.status).toBe(200);
      for (const w of file.body.warnings) warnings[w.code] = (warnings[w.code] ?? 0) + 1;
    }
    expect(warnings.passport_missing).toBe(1);
    expect(warnings.passport_expiring).toBe(3);
  });

  it('takes the money by every method, with its papers, deposits, refund, expenses and invoices', async () => {
    expect(await countBy('payment', 'method')).toEqual({ cash: 7, cheque: 2, lcn: 1, transfer: 4, card: 3, bank_deposit: 1 });
    expect(await count('payment', `method = 'cash' AND stamp_duty_minor = round(amount_minor * 0.0025)`)).toBe(7);
    expect(await count('payment', `method <> 'cash' AND stamp_duty_minor <> 0`)).toBe(0);
    expect(await countBy('payment', `coalesce(instrument_status, 'none')`)).toEqual({ none: 15, cleared: 1, bounced: 1, in_hand: 1 });
    expect(await countBy('bank_deposit', 'kind')).toEqual({ cash: 1, cheques: 1 });
    expect(await countBy('refund', 'status')).toEqual({ paid: 1 });
    expect(await countBy('cash_session', 'status')).toEqual({ open: 2, closed: 1 });
    expect(await countBy('expense', 'method')).toEqual({ cash: 1, transfer: 1, card: 1 });
    expect(await countBy('invoice', 'kind')).toEqual({ invoice: 2, credit_note: 1 });
    expect(await count('payment_schedule', 'NOT is_cancelled')).toBeGreaterThanOrEqual(17);
  });

  it('leaves every file with a balance that adds up: total − paid + refunded = due', async () => {
    const rows = await tenant((db) =>
      db.query(
        `SELECT b.id, b.ref, b.status, b.total_minor, b.discount_minor, b.cancellation_fee_minor,
                v.paid_minor, v.pending_instrument_minor, v.refunded_minor, v.balance_minor,
                coalesce((SELECT sum(l.total_minor) FROM booking_line l WHERE l.booking_id = b.id AND l.status <> 'cancelled'), 0)::bigint AS live_lines_minor,
                coalesce((SELECT sum(pa.amount_minor) FROM payment_allocation pa JOIN payment p ON p.id = pa.payment_id
                          WHERE pa.booking_id = b.id AND p.status = 'valid' AND coalesce(p.instrument_status, '') NOT IN ('bounced', 'returned')), 0)::bigint AS counted_minor,
                coalesce((SELECT sum(r.amount_minor) FROM refund r WHERE r.booking_id = b.id AND r.status = 'paid'), 0)::bigint AS refunds_paid_minor,
                coalesce((SELECT sum(s.amount_minor) FROM payment_schedule s WHERE s.booking_id = b.id AND NOT s.is_cancelled), 0)::bigint AS plan_minor
         FROM booking b JOIN v_booking_balance v ON v.booking_id = b.id ORDER BY b.ref`,
      ),
    );
    expect(rows).toHaveLength(15);
    const list = await owner.get('/bookings?limit=100');
    const listed = new Map<string, any>(list.body.items.map((i: any) => [i.id, i]));

    for (const b of rows) {
      // The file's own total: its live lines less the discount, or the fee it keeps once cancelled.
      const expectedTotal = b.status === 'cancelled' ? b.cancellation_fee_minor : b.live_lines_minor - b.discount_minor;
      expect(b.total_minor, `${b.ref} total`).toBe(expectedTotal);
      // The balance view against the raw receipts and refunds.
      expect(b.paid_minor, `${b.ref} paid`).toBe(b.counted_minor);
      expect(b.refunded_minor, `${b.ref} refunded`).toBe(b.refunds_paid_minor);
      expect(b.total_minor - b.paid_minor + b.refunded_minor, `${b.ref} due`).toBe(b.balance_minor);
      expect(b.balance_minor, `${b.ref} is not overpaid`).toBeGreaterThanOrEqual(0);

      // The money module's account of the file, the bookings module's list and the file itself say the same.
      const account = await owner.get(`/bookings/${b.id}/account`);
      expect(account.status).toBe(200);
      expect(
        { total: account.body.total_minor, paid: account.body.paid_minor, pending: account.body.pending_instrument_minor, refunded: account.body.refunded_minor, due: account.body.balance_minor },
        `${b.ref} account`,
      ).toEqual({ total: b.total_minor, paid: b.paid_minor, pending: b.pending_instrument_minor, refunded: b.refunded_minor, due: b.balance_minor });
      const item = listed.get(b.id);
      expect({ paid: item.paid_minor, refunded: item.refunded_minor, due: item.balance_minor }, `${b.ref} in the list`).toEqual({ paid: b.paid_minor, refunded: b.refunded_minor, due: b.balance_minor });
      const file = await owner.get(`/bookings/${b.id}`);
      expect(file.body.balance.balance_minor, `${b.ref} on the file`).toBe(b.balance_minor);

      // A sold file has a plan that adds up to its total; a quote or an option has none yet.
      if (['confirmed', 'completed', 'cancelled'].includes(b.status)) {
        expect(b.plan_minor, `${b.ref} plan`).toBe(b.total_minor);
        expect(account.body.plan_in_sync, `${b.ref} plan in sync`).toBe(true);
      } else {
        expect(b.plan_minor, `${b.ref} has no plan yet`).toBe(0);
      }
    }

    const byRef = Object.fromEntries(rows.map((b) => [b.ref.slice(-2), b]));
    // Paid in full; a cheque that bounced counts for nothing; a cancelled file keeps its fee and gave the rest back.
    expect(byRef['03']).toMatchObject({ status: 'confirmed', balance_minor: 0 });
    expect(byRef['11']).toMatchObject({ status: 'completed', balance_minor: 0 });
    expect(byRef['14']).toMatchObject({ status: 'confirmed', paid_minor: 0, balance_minor: 1_180_000 });
    expect(byRef['07']).toMatchObject({ status: 'cancelled', total_minor: 341_500, paid_minor: 800_000, refunded_minor: 458_500, balance_minor: 0 });
    expect(byRef['02'].pending_instrument_minor).toBe(2_000_000);
  });

  it('keeps every cash session at float + movements, the closed one 20 DH short', async () => {
    const sessions = await tenant((db) =>
      db.query(
        `SELECT s.id, s.status, s.opening_float_minor, s.expected_minor, s.counted_minor, s.variance_minor,
                coalesce((SELECT sum(m.amount_minor) FROM cash_movement m WHERE m.cash_session_id = s.id), 0)::bigint AS movements_minor,
                (SELECT count(*)::int FROM cash_movement m WHERE m.cash_session_id = s.id) AS movements,
                coalesce((SELECT sum(m.amount_minor) FROM cash_movement m WHERE m.cash_session_id = s.id AND m.kind = 'payment_in'), 0)::bigint AS receipts_in_minor,
                coalesce((SELECT sum(p.amount_minor + p.stamp_duty_minor) FROM payment p WHERE p.cash_session_id = s.id AND p.method = 'cash' AND p.status = 'valid'), 0)::bigint AS cash_receipts_minor
         FROM cash_session s ORDER BY s.opened_at`,
      ),
    );
    expect(sessions).toHaveLength(3);
    for (const s of sessions) {
      const sheet = await owner.get(`/cash-sessions/${s.id}`);
      expect(sheet.status).toBe(200);
      expect(sheet.body.movements_total_minor).toBe(s.movements_minor);
      expect(sheet.body.expected_now_minor).toBe(s.opening_float_minor + s.movements_minor);
      // A cash receipt enters the drawer with its stamp duty.
      expect(s.receipts_in_minor).toBe(s.cash_receipts_minor);
      expect(s.movements).toBeGreaterThanOrEqual(3);
      if (s.status === 'closed') {
        expect(s.expected_minor).toBe(s.opening_float_minor + s.movements_minor);
        expect(s.variance_minor).toBe(s.counted_minor - s.expected_minor);
        expect(s.variance_minor).toBe(-2000);
      }
    }
    expect(await countBy('cash_movement', 'kind')).toEqual({ payment_in: 7, float_in: 1, float_out: 1, expense_out: 1, deposit_to_bank: 1, refund_out: 1 });
  });

  it('shows the same seats left from the departure and from the booking screen', async () => {
    const expected: Record<string, { beds: number; held: number; left: number }> = {
      'OMRA-DEMO-01': { beds: 12, held: 2, left: 31 },
      'IST-DEMO-01': { beds: 7, held: 2, left: 21 },
    };
    for (const [code, want] of Object.entries(expected)) {
      const list = await owner.get(`/departures?q=${code}`);
      const departure = await owner.get(`/departures/${list.body.items[0].id}`);
      expect({ beds: departure.body.summary.beds_confirmed, held: departure.body.summary.beds_option_held, left: departure.body.summary.seats_left }, code).toEqual(want);
      const preview = await owner.post('/bookings/price-preview', { departure_id: departure.body.id, tier_id: departure.body.tiers[0].id, travellers: [{ pax_type: 'adult', occupancy: 2 }] });
      expect(preview.status).toBe(200);
      expect(preview.body.seats.left, `${code} seats on the booking screen`).toBe(want.left);
      // What the departure says was sold and collected is what the money module counts on its confirmed files and on
      // the cancelled files that keep a fee or still hold money.
      const money = await tenant((db) =>
        db.one(
          `SELECT coalesce(sum(CASE WHEN b.status = 'cancelled' THEN b.cancellation_fee_minor ELSE v.total_minor END), 0)::bigint AS sold,
                  coalesce(sum(v.paid_minor - v.refunded_minor), 0)::bigint AS paid
           FROM booking b JOIN v_booking_balance v ON v.booking_id = b.id
           WHERE b.departure_id = $1
             AND (b.status IN ('confirmed', 'completed') OR (b.status = 'cancelled' AND (b.cancellation_fee_minor > 0 OR v.paid_minor > 0 OR v.refunded_minor > 0)))`,
          [departure.body.id],
        ),
      );
      expect({ sold: departure.body.summary.sold_minor, paid: departure.body.summary.paid_minor }, code).toEqual(money);
    }
  });

  it('writes the journal for what it did, and nothing outside the API', async () => {
    // Every POST carried its own Idempotency-Key except the four that create an account with a password.
    const keys = await count('idempotency_key');
    const writes = Number((firstRun.find((l) => l.startsWith('Terminé :')) ?? '').match(/(\d+) requêtes POST/)?.[1]);
    expect(keys).toBe(writes);
    expect(await count('idempotency_key', 'response_body IS NULL')).toBe(0);
    const journal = await owner.get('/audit-log?limit=1');
    expect(journal.status).toBe(200);
    expect(journal.body.total).toBeGreaterThan(keys);
  });

  it('changes nothing when it runs a second time', async () => {
    const before = await fingerprint();
    const secondRun: string[] = [];
    await seedDemo((line) => secondRun.push(line));
    expect(secondRun).toHaveLength(1);
    expect(secondRun[0]).toContain('already exists');
    expect(secondRun[0]).toContain('nothing was changed');
    expect(await fingerprint()).toEqual(before);
    expect(Object.keys(before).length).toBeGreaterThan(40);
    expect(before.booking?.startsWith('15:')).toBe(true);
  });

  it('refuses to run on a production server unless it is asked to', async () => {
    const env = { node: process.env.NODE_ENV, allow: process.env.SEED_DEMO_ALLOW };
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SEED_DEMO_ALLOW;
      const refused: string[] = [];
      await expect(seedDemo((line) => refused.push(line))).rejects.toThrow(/SEED_DEMO_ALLOW=1/);
      expect(refused).toEqual([]);
      process.env.SEED_DEMO_ALLOW = '1';
      const allowed: string[] = [];
      await seedDemo((line) => allowed.push(line));
      expect(allowed[0]).toContain('already exists');
    } finally {
      process.env.NODE_ENV = env.node;
      if (env.allow === undefined) delete process.env.SEED_DEMO_ALLOW;
      else process.env.SEED_DEMO_ALLOW = env.allow;
    }
  });

  it('stops on a refusal with the address, what it sent and what came back', async () => {
    const app = await getApp();
    const keys = new KeyRing('seed-test');
    const api = await seedSignIn(app, keys, DEMO_OWNER_EMAIL, TEST_PASSWORD);
    const sent = { first_name: '', last_name: 'Sans prénom' };
    const refusal = await api.post('/persons', sent).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal).toBeInstanceOf(SeedRefusal);
    const r = refusal as SeedRefusal;
    expect({ method: r.method, address: r.address, sent: r.sent, status: r.status, as: r.as }).toEqual({ method: 'POST', address: '/api/persons', sent, status: 400, as: DEMO_OWNER_EMAIL });
    expect((r.answer as any).error.code).toBe('validation');
    expect(r.message).toContain('POST /api/persons answered 400');
    expect(r.message).toContain(`Sent: ${JSON.stringify(sent)}`);
    expect(r.message).toContain('Received: {"error":{"code":"validation"');
    expect(keys.used).toBe(1);
    expect(await count('person')).toBe(40);

    // A sign-in that fails is reported the same way, without the password.
    const badLogin = await seedSignIn(app, keys, DEMO_OWNER_EMAIL, 'not-the-password-0000').then(
      () => null,
      (err: unknown) => err,
    );
    expect(badLogin).toBeInstanceOf(SeedRefusal);
    expect((badLogin as SeedRefusal).status).toBe(401);
    expect((badLogin as SeedRefusal).message).not.toContain('not-the-password-0000');
  });
});
