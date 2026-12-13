// What every area of the seed receives: the signed-in clients, the agency's day, and the ids created so far.
// A later module (rooming, visa, quality, finance, commissions) adds its own section as one more function taking
// this context; it finds what earlier sections made through `ctx.ids` and records what it makes the same way.
import type { SeedClient } from './client';

/** Ids of the records created so far, by kind (`supplier`, `person`, `booking`…) and by a short key chosen by the seed. */
export class Registry {
  private readonly byKind = new Map<string, Map<string, string>>();

  set(kind: string, key: string, id: string): string {
    let entries = this.byKind.get(kind);
    if (!entries) {
      entries = new Map();
      this.byKind.set(kind, entries);
    }
    if (entries.has(key)) throw new Error(`Seed: ${kind} "${key}" is recorded twice`);
    entries.set(key, id);
    return id;
  }

  /** The id recorded under this key. A missing key is a mistake in the seed itself, so it throws. */
  get(kind: string, key: string): string {
    const id = this.byKind.get(kind)?.get(key);
    if (!id) throw new Error(`Seed: no ${kind} recorded as "${key}"`);
    return id;
  }

  has(kind: string, key: string): boolean {
    return this.byKind.get(kind)?.has(key) ?? false;
  }

  keys(kind: string): string[] {
    return [...(this.byKind.get(kind)?.keys() ?? [])];
  }

  count(kind: string): number {
    return this.byKind.get(kind)?.size ?? 0;
  }
}

export interface SeedUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  /** Signed in with the one-time password the server gave when the account was created. */
  api: SeedClient;
}

export interface SeedContext {
  log: (line: string) => void;
  /** The owner: holds every right. */
  api: SeedClient;
  /** The other accounts by role code (`sales_agent`, `cashier`, `accountant`, `branch_manager`), filled by the agency section. */
  users: Record<string, SeedUser>;
  agencyId: string;
  ownerId: string;
  /** The agency's calendar day (its time zone, not the server's), YYYY-MM-DD. */
  today: string;
  currency: string;
  ids: Registry;
  /** Counters for made-up phone numbers and document numbers, so no two records share one by accident. */
  next: { phone: number; cin: number; passport: number };
}

/** A day `days` after (or before, when negative) another one. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** An instant on a given day at a local clock time, written with its offset: at('2027-02-10', '14:30', '+01:00'). */
export function at(day: string, time: string, offset: string): string {
  return `${day}T${time}:00${offset}`;
}

/** Dirhams to centimes. */
export function dh(amount: number): number {
  return Math.round(amount * 100);
}

/** A made-up Moroccan mobile number in the reserved-looking range 06 00 00 00 xx. */
export function nextPhone(ctx: SeedContext): string {
  ctx.next.phone += 1;
  if (ctx.next.phone > 99) throw new Error('Seed: the 06 00 00 00 xx range is used up');
  return `06000000${String(ctx.next.phone).padStart(2, '0')}`;
}

/** A made-up CIN: no real prefix is "ZZ". */
export function nextCin(ctx: SeedContext): string {
  ctx.next.cin += 1;
  return `ZZ${String(900000 + ctx.next.cin)}`;
}

/** A made-up passport number. */
export function nextPassport(ctx: SeedContext): string {
  ctx.next.passport += 1;
  return `ZX${String(9000000 + ctx.next.passport)}`;
}
