// Fixtures of the visa tests. People, passports, departures, bookings and rooming rows are written straight to the
// database; only the visa module's own endpoints are called.
import { expect } from 'vitest';
import { addPassport, bornYearsAgo } from './bookings.fixtures';
import { saudiCompanyWithContract } from './departures.fixtures';
import { type ApiResponse, makeBooking, makeDeparture, makePerson, type TestAgency, type TestBooking, type TestDeparture, uniq } from './helpers';

export function ok<T = any>(res: ApiResponse<T>): T {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** A day `offset` days from the departure's first day. */
export function dayFrom(day: string, offset: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export interface UmrahGroup {
  dep: TestDeparture;
  company: any;
  contract: any;
  bk: TestBooking;
  man: any;
  woman: any;
  boy: any;
}

/**
 * An open Umrah departure with its Saudi company and Nusuk contract, and one confirmed file of three travellers:
 * a man, a woman and a nine-year-old boy. Nothing of the visa module exists yet (no sync has run).
 */
export async function makeUmrahGroup(a: TestAgency, over: Record<string, unknown> = {}): Promise<UmrahGroup> {
  const { company, contract } = await saudiCompanyWithContract(a);
  const dep = await makeDeparture(a, { saudi_company_id: company.id, nusuk_contract_id: contract.id, ...over });
  const family = uniq('Bennani');
  const bk = await makeBooking(a, dep, [
    { first_name: 'Youssef', last_name: family, first_name_ar: 'يوسف', last_name_ar: 'بناني', sex: 'M', birth_date: '1980-05-12', phone: '+212661000001' },
    { first_name: 'Khadija', last_name: family, sex: 'F', birth_date: '1984-09-03', phone: '+212661000002' },
    { first_name: 'Adam', last_name: family, sex: 'M', birth_date: bornYearsAgo(9), pax_type: 'child_with_bed' },
  ]);
  const [man, woman, boy] = bk.travellers as [any, any, any];
  return { dep, company, contract, bk, man, woman, boy };
}

/** A passport that outlives the departure's return by far. */
export async function validPassport(a: TestAgency, personId: string, over: Record<string, unknown> = {}): Promise<any> {
  const far = new Date();
  far.setUTCFullYear(far.getUTCFullYear() + 4);
  return addPassport(a, personId, far.toISOString().slice(0, 10), over);
}

export async function checksOf(a: TestAgency, travellerId: string): Promise<any[]> {
  return ok(await a.api.get(`/travellers/${travellerId}/document-checks`)).items;
}

export async function codesOf(a: TestAgency, travellerId: string): Promise<string[]> {
  const rows = await a.tenant((db) =>
    db.query(
      `SELECT r.code FROM document_check dc JOIN document_requirement r ON r.id = dc.requirement_id WHERE dc.booking_traveller_id = $1 ORDER BY r.code`,
      [travellerId],
    ),
  );
  return rows.map((r) => r.code as string);
}

export async function casesOf(a: TestAgency, travellerId: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM visa_case WHERE booking_traveller_id = $1 ORDER BY kind', [travellerId]));
}

export async function openWorkItems(a: TestAgency, kind: string, entityId: string): Promise<any[]> {
  return a.tenant((db) => db.query(`SELECT * FROM work_item WHERE kind = $1 AND entity_id = $2 AND status = 'open'`, [kind, entityId]));
}

export async function journal(a: TestAgency, action: string, entityId: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 AND entity_id = $2 ORDER BY id', [action, entityId]));
}

/** Every mandatory document of the travellers verified straight in the database, so a visa case can move on. */
export async function verifyAllDocuments(a: TestAgency, travellerIds: string[]): Promise<void> {
  await a.tenant((db) =>
    db.exec(
      `UPDATE document_check dc SET status = 'verified', checked_at = now(), checked_by = $2
       FROM document_requirement r WHERE r.id = dc.requirement_id AND r.is_mandatory AND dc.booking_traveller_id = ANY($1::uuid[])`,
      [travellerIds, a.ownerId],
    ),
  );
}

/** A confirmed à la carte file (no departure) for these people, with the lines given. */
export async function makeFreeBooking(a: TestAgency, people: any[], lines: Array<Record<string, unknown>>, over: Record<string, unknown> = {}): Promise<{ booking: any; travellers: any[]; lines: any[] }> {
  return a.tenant(async (db) => {
    const { nextRef } = await import('../src/domain/sequence');
    const booking = await db.insert('booking', {
      branch_id: a.branchId,
      ref: await nextRef(db, 'booking', 'BV'),
      kind: 'alacarte',
      status: 'confirmed',
      customer_person_id: people[0].id,
      sales_user_id: a.ownerId,
      confirmed_at: new Date().toISOString(),
      created_by: a.ownerId,
      ...over,
    });
    const travellers: any[] = [];
    for (const [i, p] of people.entries()) {
      travellers.push({ ...(await db.insert('booking_traveller', { booking_id: booking.id, person_id: p.id, pax_type: 'adult', occupancy: 1, is_lead: i === 0 })), person: p });
    }
    const rows: any[] = [];
    for (const [i, line] of lines.entries()) {
      const { traveller_index, ...rest } = line as any;
      rows.push(
        await db.insert('booking_line', {
          booking_id: booking.id,
          kind: 'visa',
          label: 'Visa',
          quantity: 1,
          unit_price_minor: 90_000,
          total_minor: 90_000,
          status: 'confirmed',
          sort_order: i,
          traveller_id: traveller_index === undefined ? null : travellers[traveller_index].id,
          ...rest,
        }),
      );
    }
    return { booking, travellers, lines: rows };
  });
}

export { makePerson };
