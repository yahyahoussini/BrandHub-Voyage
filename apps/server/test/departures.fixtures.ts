// Fixtures shared by the departures test files.
import { expect } from 'vitest';
import type { ApiResponse, TestAgency } from './helpers';
import { uniq } from './helpers';

/** 'YYYY-MM-DD', `offset` days from today (UTC). */
export function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

/** An instant on `offset` days from today at the given UTC hour, with its offset. */
export function at(offset: number, hour = 10): string {
  return `${day(offset)}T${String(hour).padStart(2, '0')}:00:00+00:00`;
}

/** [status, error code] of an answer, for one-line refusal checks. */
export function refusal(res: ApiResponse): [number, string | undefined] {
  return [res.status, res.body?.error?.code];
}

/** A draft Umrah departure created through the API: 60 days out, 14 nights, 40 places, nothing else. */
export async function draftDeparture(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/departures', { kind: 'umrah', code: uniq('omra-'), title: 'Omra test', departs_on: day(60), returns_on: day(74), capacity: 40, ...over });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

export async function addTier(a: TestAgency, departureId: string, code = 'ECO', name = 'Économique'): Promise<any> {
  const res = await a.api.post(`/departures/${departureId}/tiers`, { code, name });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** A draft with one tier and one adult price: the least a departure needs to be opened. */
export async function sellableDraft(a: TestAgency, over: Record<string, unknown> = {}): Promise<{ departure: any; tier: any }> {
  const departure = await draftDeparture(a, over);
  const tier = await addTier(a, departure.id);
  const res = await a.api.put(`/departures/${departure.id}/prices`, { cells: [{ tier_id: tier.id, pax_type: 'adult', occupancy: 4, price_minor: 1_800_000 }] });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { departure, tier };
}

export async function setStatus(a: TestAgency, departureId: string, to: string, reason?: string): Promise<ApiResponse> {
  return a.api.post(`/departures/${departureId}/status`, { to, ...(reason ? { reason } : {}) });
}

/** A Saudi Umrah company with an active Nusuk contract covering day(from)…day(to). */
export async function saudiCompanyWithContract(a: TestAgency, from = -30, to = 300): Promise<{ company: any; contract: any }> {
  return a.tenant(async (db) => {
    const company = await db.insert('supplier', { kind: 'saudi_umrah_company', name: `Société Omra ${uniq()}`, country: 'SA' });
    const contract = await db.insert('supplier_contract', { supplier_id: company.id, kind: 'nusuk_agent', reference: uniq('NUSUK-'), starts_on: day(from), ends_on: day(to), status: 'active' });
    return { company, contract };
  });
}

export async function auditActions(a: TestAgency, entityId: string): Promise<string[]> {
  const rows = await a.tenant((db) => db.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [entityId]));
  return rows.map((r) => r.action as string);
}
