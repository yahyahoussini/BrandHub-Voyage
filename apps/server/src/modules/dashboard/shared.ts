// Pieces shared by the dashboard's files: which right opens which kind of record, the order of priorities,
// the bounds of a day on the agency's clock, and the CSV writer of the reports.
import type { Permission } from '@voyage/shared';
import { type Ctx, RawResponse } from '../../core/http';

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];
/** Smaller = shown first. */
export const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
export const PRIORITY_RANK_SQL = `CASE wi.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

/**
 * The right that lets a person read each kind of record a to-do item can point at (any one of the list is enough).
 * An item about a kind that is not listed here is shown only to the person it is assigned to and to its author.
 */
export const ENTITY_READ: Record<string, Permission[]> = {
  booking: ['bookings.read'],
  booking_traveller: ['bookings.read'],
  departure: ['departures.read'],
  person: ['crm.read'],
  organisation: ['crm.read'],
  lead: ['crm.read'],
  payment: ['payments.read'],
  payment_schedule: ['payments.read'],
  refund: ['payments.read'],
  invoice: ['payments.read'],
  cash_session: ['cash.supervise'],
  expense: ['finance.read'],
  supplier: ['finance.read'],
  supplier_invoice: ['finance.read'],
  visa_case: ['visa.read'],
  document_check: ['visa.read'],
  room: ['rooming.read'],
  incident: ['quality.read'],
  feedback: ['quality.read'],
  public_review: ['quality.read'],
  commission: ['commissions.read'],
};

export function canAny(ctx: Ctx, needed: Permission[]): boolean {
  return needed.some((p) => ctx.can(p));
}

/** The kinds of record whose to-do items the caller may read. */
export function readableEntityTypes(ctx: Ctx): string[] {
  return Object.entries(ENTITY_READ)
    .filter(([, needed]) => canAny(ctx, needed))
    .map(([type]) => type);
}

/**
 * ` AND (…)` limiting work_item rows (alias wi) to what the caller may see: the items assigned to them or written by
 * them, and the items of their branches about a kind of record they may read (or about no record at all).
 */
export function workItemScope(ctx: Ctx, params: unknown[]): string {
  params.push(ctx.userId);
  const me = `$${params.length}`;
  params.push(readableEntityTypes(ctx));
  const types = `$${params.length}`;
  let branch = '';
  if (ctx.branchIds) {
    params.push(ctx.branchIds);
    branch = ` AND (wi.branch_id IS NULL OR wi.branch_id = ANY($${params.length}::uuid[]))`;
  }
  return ` AND (wi.assigned_to = ${me} OR wi.created_by = ${me} OR ((wi.entity_type IS NULL OR wi.entity_type = ANY(${types}::text[]))${branch}))`;
}

/** The first instant of a day on the agency's clock, as SQL. `day` and `tz` are parameter placeholders ($n). */
export function dayStart(day: string, tz: string): string {
  return `(${day}::date::timestamp AT TIME ZONE ${tz})`;
}

/** The first instant of the day after `day` on the agency's clock, as SQL. */
export function dayEnd(day: string, tz: string): string {
  return `((${day}::date + 1)::timestamp AT TIME ZONE ${tz})`;
}

/** A receipt that counts as money received: not voided, and its cheque or LCN did not come back unpaid. `p` = payment alias. */
export function countsAsPaid(p: string): string {
  return `${p}.status = 'valid' AND (${p}.instrument_status IS NULL OR ${p}.instrument_status NOT IN ('bounced','returned'))`;
}

/** YYYY-MM-DD plus a number of days (calendar arithmetic, no clock involved). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM-DD plus a number of months; the 31st plus one month lands on the last day of the shorter month. */
export function addMonths(day: string, months: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.toISOString().slice(0, 10);
}

/** Share of `part` in `whole` in basis points (10000 = 100 %), null when there is nothing to divide by. */
export function basisPoints(part: number, whole: number | null): number | null {
  if (whole === null || whole <= 0) return null;
  return Math.round((part * 10000) / whole);
}

// ── CSV, as the agencies' spreadsheets open it: semicolon-separated, UTF-8 with a byte-order mark (Arabic names stay
// readable in Excel), CRLF line ends, amounts with a decimal comma. Same file shape as the other modules' exports. ──

export type Cell = string | number | null | undefined;

const BYTE_ORDER_MARK = '﻿';

// A cell that a spreadsheet would run as a formula is prefixed with an apostrophe. A phone number ("+212 600-000000")
// or a negative amount ("-150,00") is only digits and separators after its sign, so it is left as written.
function neutralise(text: string): string {
  if (/^[=@\t\r]/.test(text)) return `'${text}`;
  if (/^[+-]/.test(text) && !/^[+-][\d\s().,-]*$/.test(text)) return `'${text}`;
  return text;
}

function cell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const text = neutralise(String(value));
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(cell).join(';'));
  return `${BYTE_ORDER_MARK}${lines.join('\r\n')}\r\n`;
}

export function csvResponse(filename: string, headers: string[], rows: Cell[][]): RawResponse {
  return new RawResponse('text/csv; charset=utf-8', toCsv(headers, rows), filename);
}

/** Centimes as a spreadsheet number: 1770050 → "17700,50". */
export function csvAmount(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  const abs = Math.abs(Math.round(minor));
  return `${minor < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Basis points as a percentage with one decimal: 8667 → "86,7". */
export function csvPercent(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return '';
  return (Math.round(bp / 10) / 10).toFixed(1).replace('.', ',');
}
