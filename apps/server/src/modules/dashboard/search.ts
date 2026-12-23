// GET /search: the search box of the top bar. One query, the five best answers of each kind the caller may read:
// people (name, phone, CIN, passport number), files (reference), departures (code, name), receipts (number).
// People are matched the way the customer register matches them, so both boxes find the same person.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Ctx, branchClause, route } from '../../core/http';
import { agencyToday } from '../../domain/clock';

const TOP = 5;

// The accented letters of French names, folded so that "benali" finds "Bénali".
const ACCENTED = 'àâäáãåçèéêëìíîïñòóôöõùúûüýÿ';
const PLAIN = 'aaaaaaceeeeiiiinooooouuuuyy';
const fold = (expr: string): string => `translate(${expr}, '${ACCENTED}', '${PLAIN}')`;
// References, codes and identity numbers are compared upper-case, without the spaces, dots, dashes and slashes people add or drop.
const compactSql = (expr: string): string => `upper(regexp_replace(coalesce(${expr}, ''), '[\\s./-]', '', 'g'))`;

function foldWords(q: string): string[] {
  return q.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 8);
}

function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function compact(q: string): string {
  return q.replace(/[\s./-]/g, '').toUpperCase();
}

class Params {
  readonly values: unknown[] = [];
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

async function persons(ctx: Ctx, q: string) {
  const p = new Params();
  const any: string[] = [];
  // Every word must be found in the names, CIN, phone or e-mail…
  const words = foldWords(q);
  if (words.length > 0) any.push(words.map((w) => `${fold('pe.search_text')} LIKE ${p.add(`%${likeEscape(w)}%`)}`).join(' AND '));
  // …or the whole of it is a CIN or a document number, typed with or without separators…
  const number = compact(q);
  if (number.length >= 3) {
    const like = p.add(`%${likeEscape(number)}%`);
    any.push(`${compactSql('pe.cin')} LIKE ${like}`);
    any.push(`EXISTS (SELECT 1 FROM person_document pd WHERE pd.person_id = pe.id AND ${compactSql('pd.number')} LIKE ${like})`);
  }
  // …or a phone number in whichever form it was typed: 0661…, +212 661… and 00212661… are the same digits.
  const digits = q.replace(/\D/g, '');
  if (/^[+\d\s().\-/]+$/.test(q) && digits.length >= 4) {
    const core = digits.replace(/^00/, '').replace(/^212/, '').replace(/^0/, '');
    if (core.length >= 3) any.push(`regexp_replace(concat_ws(' ', pe.phone, pe.phone2, pe.whatsapp), '[^0-9 ]', '', 'g') LIKE ${p.add(`%${core}%`)}`);
  }
  if (any.length === 0) return [];
  return ctx.db.query(
    `SELECT pe.id, pe.first_name, pe.last_name, pe.first_name_ar, pe.last_name_ar, pe.cin, pe.phone, pe.city,
            (SELECT pd.number FROM person_document pd WHERE pd.person_id = pe.id AND pd.kind = 'passport'
             ORDER BY pd.expires_on DESC NULLS LAST, pd.issued_on DESC NULLS LAST, pd.created_at DESC LIMIT 1) AS passport_no
     FROM person pe
     WHERE NOT pe.is_archived AND (${any.map((clause) => `(${clause})`).join(' OR ')})
     ORDER BY pe.last_name, pe.first_name, pe.id
     LIMIT ${p.add(TOP)}`,
    p.values,
  );
}

async function bookings(ctx: Ctx, q: string) {
  const ref = compact(q);
  if (ref.length < 2) return [];
  const params: unknown[] = [`%${likeEscape(ref)}%`, ref, TOP];
  return ctx.db.query(
    `SELECT b.id, b.ref, b.kind, b.status, b.branch_id, b.travel_start, b.departure_id, d.code AS departure_code,
            coalesce(nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), o.name) AS customer_name
     FROM booking b
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     LEFT JOIN departure d ON d.id = b.departure_id
     WHERE ${compactSql('b.ref')} LIKE $1${branchClause(ctx, 'b.branch_id', params)}
     ORDER BY (${compactSql('b.ref')} = $2) DESC, b.created_at DESC, b.ref
     LIMIT $3`,
    params,
  );
}

async function departures(ctx: Ctx, q: string, today: string) {
  const p = new Params();
  const any: string[] = [];
  const code = compact(q);
  if (code.length >= 2) any.push(`${compactSql('d.code')} LIKE ${p.add(`%${likeEscape(code)}%`)}`);
  const words = foldWords(q);
  if (words.length > 0) any.push(words.map((w) => `${fold('lower(d.title)')} LIKE ${p.add(`%${likeEscape(w)}%`)}`).join(' AND '));
  if (any.length === 0) return [];
  const day = p.add(today);
  const where = `WHERE (${any.map((clause) => `(${clause})`).join(' OR ')})${branchClause(ctx, 'd.branch_id', p.values)}`;
  // Coming departures first, the nearest on top; then past ones, the most recent on top.
  return ctx.db.query(
    `SELECT d.id, d.code, d.title, d.title_ar, d.kind, d.status, d.branch_id, d.departs_on, d.returns_on
     FROM departure d
     ${where}
     ORDER BY (d.departs_on < ${day}::date), abs(d.departs_on - ${day}::date), d.code
     LIMIT ${p.add(TOP)}`,
    p.values,
  );
}

async function payments(ctx: Ctx, q: string) {
  const number = compact(q);
  if (number.length < 2) return [];
  const params: unknown[] = [`%${likeEscape(number)}%`, number, TOP];
  return ctx.db.query(
    `SELECT p.id, p.receipt_no, p.payer_name, p.method, p.amount_minor, p.currency, p.received_at, p.status, p.branch_id
     FROM payment p
     WHERE ${compactSql('p.receipt_no')} LIKE $1${branchClause(ctx, 'p.branch_id', params)}
     ORDER BY (${compactSql('p.receipt_no')} = $2) DESC, p.received_at DESC, p.receipt_no
     LIMIT $3`,
    params,
  );
}

export function registerSearchRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/search',
    permission: null,
    query: z.object({ q: z.string().trim().min(2).max(100) }),
    handler: async (ctx, { query }) => {
      const answer: Record<string, unknown> = { q: query.q };
      if (ctx.can('crm.read')) answer.persons = await persons(ctx, query.q);
      if (ctx.can('bookings.read')) answer.bookings = await bookings(ctx, query.q);
      if (ctx.can('departures.read')) answer.departures = await departures(ctx, query.q, await agencyToday(ctx.db, ctx.agencyId));
      if (ctx.can('payments.read')) answer.payments = await payments(ctx, query.q);
      return answer;
    },
  });
}
