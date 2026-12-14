// The passports the agency keeps for its customers. Every hand-over is one line of passport_custody; the last line
// of a person says where their passport is (v_passport_location). The rules here keep that chain unbroken:
// nothing leaves the agency that the agency does not hold, and nothing is received twice.
import { randomUUID } from 'node:crypto';
import { PASSPORT_ACTIONS, type PassportAction } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { badRequest, forbidden, notFound, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { raiseWorkItem, resolveWorkItems } from '../../domain/work-items';
import { displayName, inBranches, LIVE_TRAVELLER_SQL, loadDeparture, newestDocumentSql, parseIdList } from './shared';

/** The work item raised when a passport is declared lost, on the person. */
export const PASSPORT_LOST = 'passport_lost';

const HOLDERS = ['agency', 'partner', 'guide', 'customer', 'lost', 'none'] as const;
type Holder = (typeof HOLDERS)[number];

const HOLDER_AFTER: Record<PassportAction, Holder> = {
  received_from_customer: 'agency',
  returned_from_partner: 'agency',
  sent_to_partner: 'partner',
  handed_to_guide: 'guide',
  returned_to_customer: 'customer',
  lost: 'lost',
  stored: 'agency',
};
/** The agency must hold the passport to do these. */
const NEEDS_CUSTODY: readonly PassportAction[] = ['sent_to_partner', 'handed_to_guide', 'returned_to_customer', 'stored'];
/** A passport the agency already holds cannot come in again. */
const INCOMING: readonly PassportAction[] = ['received_from_customer', 'returned_from_partner'];
/** Who has it must be written down when it leaves for someone who is not its owner. */
const NEEDS_COUNTERPARTY: readonly PassportAction[] = ['sent_to_partner', 'handed_to_guide'];
/** Taking a passport in at the counter and giving it back to its owner is everyday work of whoever serves the customer. */
const COUNTER_ACTIONS: readonly PassportAction[] = ['received_from_customer', 'returned_to_customer'];

const ACTION_TEXT: Record<PassportAction, string> = {
  received_from_customer: 'reçu du client',
  sent_to_partner: 'envoyé au partenaire',
  returned_from_partner: 'revenu du partenaire',
  handed_to_guide: 'remis au guide',
  returned_to_customer: 'rendu au client',
  lost: 'déclaré perdu',
  stored: 'rangé',
};

const zPlace = z.string().trim().max(200).nullish().transform((v) => (v === '' ? null : v));
const movesBody = z.strictObject({
  person_ids: z.array(zId).min(1).max(500).optional(),
  traveller_ids: z.array(zId).min(1).max(500).optional(),
  action: z.enum(PASSPORT_ACTIONS),
  counterparty: zPlace,
  location: zPlace,
  note: zOptText,
});

const listQuery = zListQuery.extend({
  departure_id: zId.optional(),
  booking_id: zId.optional(),
  holder: z.enum(HOLDERS).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  /** `1`: the passports the agency holds with no place written. */
  without_location: z.literal('1').optional(),
});

const batchesQuery = z.object({
  departure_id: zId.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

const slipQuery = z.object({ ids: z.string().min(1).max(20_000).optional(), batch: zId.optional() });

// One custody line with the person, the passport that moved (else the newest on file) and who recorded it.
const LINE_SELECT = `SELECT pc.id, pc.person_id, pc.person_document_id, pc.booking_traveller_id, pc.batch_id, pc.action, pc.at, pc.location, pc.counterparty, pc.user_id, pc.note, pc.created_at,
       u.full_name AS user_name,
       p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.nationality, p.phone,
       coalesce(moved.number, pass.number) AS passport_no, coalesce(moved.expires_on, pass.expires_on) AS passport_expires_on,
       b.ref AS booking_ref
     FROM passport_custody pc
     JOIN person p ON p.id = pc.person_id
     LEFT JOIN app_user u ON u.id = pc.user_id
     LEFT JOIN person_document moved ON moved.id = pc.person_document_id
     LEFT JOIN LATERAL (${newestDocumentSql('pc.person_id', `'passport'`)}) pass ON true
     LEFT JOIN booking_traveller bt ON bt.id = pc.booking_traveller_id
     LEFT JOIN booking b ON b.id = bt.booking_id`;

function lineOut(row: Row) {
  return { ...row, holder: HOLDER_AFTER[row.action as PassportAction] };
}

export function registerPassportRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/passports/moves', permission: ['visa.read', 'visa.write'], body: movesBody,
    handler: async (ctx, { body }) => {
      const action = body.action;
      if (!ctx.can('visa.write') && !(COUNTER_ACTIONS.includes(action) && ctx.can('bookings.write'))) throw forbidden();
      if ((body.person_ids === undefined) === (body.traveller_ids === undefined)) throw badRequest('Give person_ids or traveller_ids, one of the two');
      if (NEEDS_COUNTERPARTY.includes(action) && !body.counterparty) {
        throw ruleViolation('counterparty_required', action === 'handed_to_guide' ? 'Say which guide takes the passports.' : 'Say which partner the passports are sent to.');
      }
      // Putting a passport away is nothing but its new place.
      if (action === 'stored' && !body.location) throw ruleViolation('location_required', 'Say where the passports are put away.');

      // Who is concerned: one line per person, whatever was sent.
      const people = new Map<string, { person_id: string; traveller_id: string | null }>();
      if (body.traveller_ids) {
        const ids = [...new Set(body.traveller_ids)];
        const travellers = await ctx.db.query('SELECT bt.id, bt.person_id, b.branch_id FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id WHERE bt.id = ANY($1::uuid[])', [ids]);
        const byId = new Map(travellers.map((t) => [t.id as string, t]));
        for (const id of ids) {
          const t = byId.get(id);
          if (!t || !inBranches(ctx, t.branch_id)) throw notFound('Traveller');
          if (!people.has(t.person_id)) people.set(t.person_id, { person_id: t.person_id, traveller_id: t.id });
        }
      } else {
        for (const id of new Set(body.person_ids)) people.set(id, { person_id: id, traveller_id: null });
      }
      const personIds = [...people.keys()].sort();

      // The persons are held until the end: two hand-overs of the same passport at the same moment run one after the other.
      const persons = await ctx.db.query(
        `SELECT p.id, p.first_name, p.last_name, p.branch_id, pass.id AS passport_id, pass.number AS passport_no
         FROM person p
         LEFT JOIN LATERAL (${newestDocumentSql('p.id', `'passport'`)}) pass ON true
         WHERE p.id = ANY($1::uuid[])
         ORDER BY p.id
         FOR NO KEY UPDATE OF p`,
        [personIds],
      );
      if (persons.length !== personIds.length) throw notFound('Person');
      const located = await ctx.db.query('SELECT person_id, holder, counterparty FROM v_passport_location WHERE person_id = ANY($1::uuid[])', [personIds]);
      const holderOf = new Map(located.map((l) => [l.person_id as string, l]));
      const holder = (personId: string): Holder => (holderOf.get(personId)?.holder as Holder | undefined) ?? 'none';

      // `lost` is always accepted: a loss is reported whatever the record says.
      if (action !== 'lost') {
        const refused = persons.filter((p) => (NEEDS_CUSTODY.includes(action) ? holder(p.id) !== 'agency' : holder(p.id) === 'agency'));
        if (refused.length > 0) {
          const details = { action, persons: refused.map((p) => ({ person_id: p.id, name: displayName(p), holder: holder(p.id) })) };
          if (NEEDS_CUSTODY.includes(action)) throw ruleViolation('not_in_custody', `The agency does not hold the passport of ${refused.length} of ${persons.length} person(s). Nothing was recorded.`, details);
          throw ruleViolation('already_in_custody', `The agency already holds the passport of ${refused.length} of ${persons.length} person(s). Nothing was recorded.`, details);
        }
      }

      // A passport that comes back without a name on the line comes back from whoever had it.
      const counterpartyOf = (personId: string): string | null => body.counterparty ?? (action === 'returned_from_partner' ? (holderOf.get(personId)?.counterparty ?? null) : null);
      // One id for everything recorded here: the family's or the group's slip is found again by it.
      const batchId = randomUUID();
      const inserted = await ctx.db.query<{ id: string; person_id: string }>(
        `INSERT INTO passport_custody (agency_id, person_id, person_document_id, booking_traveller_id, action, at, location, counterparty, user_id, note, batch_id)
         SELECT $1, m.person_id, m.document_id, m.traveller_id, $6, clock_timestamp(), $7, m.counterparty, $8, $9, $10
         FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[]) AS m(person_id, document_id, traveller_id, counterparty)
         RETURNING id, person_id`,
        [
          ctx.agencyId,
          persons.map((p) => p.id),
          persons.map((p) => p.passport_id),
          persons.map((p) => people.get(p.id)?.traveller_id ?? null),
          persons.map((p) => counterpartyOf(p.id)),
          action,
          body.location ?? null,
          ctx.userId,
          body.note ?? null,
          batchId,
        ],
      );
      const lineOf = new Map(inserted.map((l) => [l.person_id, l.id]));

      for (const p of persons) {
        const before = holder(p.id);
        await ctx.audit('passport.moved', 'person', p.id, `Passeport de ${displayName(p)} : ${ACTION_TEXT[action]}${counterpartyOf(p.id) ? ` (${counterpartyOf(p.id)})` : ''}${action === 'stored' ? ` (${body.location})` : ''}`, {
          action,
          from_holder: before,
          to_holder: HOLDER_AFTER[action],
          counterparty: counterpartyOf(p.id),
          location: body.location ?? null,
          passport_custody_id: lineOf.get(p.id),
          batch_id: batchId,
          person_document_id: p.passport_id,
        });
        if (action === 'lost') {
          await raiseWorkItem(ctx.db, {
            kind: PASSPORT_LOST,
            title: `Passeport perdu : ${displayName(p)}`,
            detail: `Passeport${p.passport_no ? ` n° ${p.passport_no}` : ''} déclaré perdu${before === 'none' ? '' : ` (dernier détenteur connu : ${before}${holderOf.get(p.id)?.counterparty ? `, ${holderOf.get(p.id)?.counterparty}` : ''})`}.${body.note ? ` ${body.note}` : ''} Prévenir le client et lancer les démarches de remplacement.`,
            entity_type: 'person',
            entity_id: p.id,
            branch_id: p.branch_id ?? null,
            priority: 'urgent',
            created_by: ctx.userId,
          });
        } else if (INCOMING.includes(action) && before === 'lost') {
          // Found again.
          await resolveWorkItems(ctx.db, PASSPORT_LOST, p.id, ctx.userId);
        }
      }

      const items = await ctx.db.query(`${LINE_SELECT} WHERE pc.id = ANY($1::uuid[]) ORDER BY p.last_name, p.first_name, pc.id`, [inserted.map((l) => l.id)]);
      return { action, holder: HOLDER_AFTER[action], batch_id: batchId, moved: items.length, ids: items.map((i) => i.id as string), items: items.map(lineOut) };
    },
  });

  route(app, {
    // Where each passport is. With a departure: one row per traveller of the group, handled or not.
    // Without: every person whose passport was ever handled.
    method: 'GET', url: '/passports', permission: 'visa.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let from: string;
      let traveller = 'NULL::uuid AS booking_traveller_id, NULL::uuid AS booking_id, NULL::text AS booking_ref';
      if (query.departure_id) {
        const departure = await loadDeparture(ctx, query.departure_id);
        params.push(departure.id);
        // A person booked twice on the same departure has one passport: one row.
        from = `FROM (SELECT DISTINCT ON (bt.person_id) bt.person_id, bt.id AS booking_traveller_id, bt.booking_id, b.ref AS booking_ref
                      FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
                      WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
                      ORDER BY bt.person_id, bt.created_at, bt.id) t
                JOIN person p ON p.id = t.person_id
                LEFT JOIN v_passport_location loc ON loc.person_id = p.id`;
        traveller = 't.booking_traveller_id, t.booking_id, t.booking_ref';
      } else {
        if (query.holder === 'none') throw badRequest('holder=none needs departure_id: it lists the travellers of a departure whose passport was never handled');
        if (query.booking_id) throw badRequest('booking_id needs departure_id: it narrows a departure to the travellers of one file');
        from = 'FROM v_passport_location loc JOIN person p ON p.id = loc.person_id';
      }
      let where = 'true';
      // One file of the departure: the family that hands its passports over together.
      if (query.booking_id) {
        params.push(query.booking_id);
        where += ` AND t.booking_id = $${params.length}`;
      }
      if (query.q) {
        params.push(`%${query.q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
        where += ` AND (p.search_text LIKE $${params.length} OR EXISTS (SELECT 1 FROM person_document pd WHERE pd.person_id = p.id AND pd.kind = 'passport' AND lower(pd.number) LIKE $${params.length}))`;
      }
      const counted = await ctx.db.query<{ holder: Holder; n: number }>(`SELECT coalesce(loc.holder, 'none') AS holder, count(*)::int AS n ${from} WHERE ${where} GROUP BY 1`, params);
      const counts = Object.fromEntries(HOLDERS.map((h) => [h, 0])) as Record<Holder, number>;
      for (const c of counted) counts[c.holder] = c.n;
      // What each storage place holds, among the passports the agency has: the shelves at a glance, whatever is filtered below.
      const places = await ctx.db.query<{ location: string | null; n: number }>(
        `SELECT loc.location, count(*)::int AS n ${from} WHERE ${where} AND loc.holder = 'agency' GROUP BY loc.location ORDER BY loc.location NULLS LAST`,
        params,
      );
      if (query.holder) {
        params.push(query.holder);
        where += ` AND coalesce(loc.holder, 'none') = $${params.length}`;
      }
      if (query.location) {
        params.push(query.location.toLowerCase());
        where += ` AND lower(loc.location) = $${params.length}`;
      }
      if (query.without_location) where += ` AND loc.holder = 'agency' AND loc.location IS NULL`;
      let total = query.holder ? counts[query.holder] : HOLDERS.reduce((sum, h) => sum + counts[h], 0);
      if (query.location || query.without_location || query.booking_id) total = (await ctx.db.scalar<number>(`SELECT count(*)::int ${from} WHERE ${where}`, params)) ?? 0;
      const items = await ctx.db.query(
        `SELECT p.id AS person_id, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.nationality, p.phone,
                coalesce(loc.holder, 'none') AS holder, loc.last_action, loc.last_at, loc.counterparty, loc.location,
                coalesce(moved.id, pass.id) AS person_document_id, coalesce(moved.number, pass.number) AS passport_no, coalesce(moved.expires_on, pass.expires_on) AS passport_expires_on,
                ${traveller}
         ${from}
         LEFT JOIN person_document moved ON moved.id = loc.person_document_id
         LEFT JOIN LATERAL (${newestDocumentSql('p.id', `'passport'`)}) pass ON true
         WHERE ${where}
         ORDER BY p.last_name, p.first_name, p.id
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      );
      return { items, total, counts, places };
    },
  });

  route(app, {
    // The hand-overs, newest first: what was recorded in one action is one line here, and its slip can be printed again.
    method: 'GET', url: '/passports/batches', permission: 'visa.read', query: batchesQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'pc.batch_id IS NOT NULL';
      if (query.departure_id) {
        const departure = await loadDeparture(ctx, query.departure_id);
        params.push(departure.id);
        where += ` AND pc.person_id IN (SELECT bt.person_id FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id WHERE b.departure_id = $${params.length})`;
      }
      const total = (await ctx.db.scalar<number>(`SELECT count(DISTINCT pc.batch_id)::int FROM passport_custody pc WHERE ${where}`, params)) ?? 0;
      const items = await ctx.db.query(
        `SELECT pc.batch_id, min(pc.action) AS action, min(pc.at) AS at, count(*)::int AS total,
                CASE WHEN count(DISTINCT coalesce(lower(pc.counterparty), '')) = 1 THEN min(pc.counterparty) END AS counterparty,
                CASE WHEN count(DISTINCT coalesce(lower(pc.location), '')) = 1 THEN min(pc.location) END AS location,
                min(pc.user_id::text)::uuid AS user_id, min(u.full_name) AS user_name,
                (array_agg(trim(coalesce(p.last_name, '') || ' ' || coalesce(p.first_name, '')) ORDER BY p.last_name, p.first_name, p.id))[1:3] AS names
         FROM passport_custody pc
         JOIN person p ON p.id = pc.person_id
         LEFT JOIN app_user u ON u.id = pc.user_id
         WHERE ${where}
         GROUP BY pc.batch_id
         ORDER BY min(pc.at) DESC, pc.batch_id
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      );
      return { items: items.map((row) => ({ ...row, holder: HOLDER_AFTER[row.action as PassportAction] })), total };
    },
  });

  route(app, {
    method: 'GET', url: '/persons/:id/passport-custody', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const person = await ctx.db.maybeOne('SELECT id, first_name, last_name, first_name_ar, last_name_ar, phone FROM person WHERE id = $1', [params.id]);
      if (!person) throw notFound('Person');
      const items = (await ctx.db.query(`${LINE_SELECT} WHERE pc.person_id = $1 ORDER BY pc.at DESC, pc.created_at DESC, pc.id`, [person.id])).map(lineOut);
      const current = await ctx.db.maybeOne('SELECT holder, last_action, last_at, counterparty, location, person_document_id, booking_traveller_id FROM v_passport_location WHERE person_id = $1', [person.id]);
      return { person, current: current ?? { holder: 'none', last_action: null, last_at: null, counterparty: null, location: null, person_document_id: null, booking_traveller_id: null }, items, total: items.length };
    },
  });

  route(app, {
    // What a hand-over slip prints: one movement, one counterparty, one day, the passports and who signs for the agency.
    method: 'GET', url: '/passports/slip', permission: 'visa.read', query: slipQuery,
    handler: async (ctx, { query }) => {
      if ((query.ids === undefined) === (query.batch === undefined)) throw badRequest('Give ids or batch, one of the two');
      const ids = query.ids === undefined ? null : parseIdList(query.ids);
      const lines = await ctx.db.query(
        `SELECT l.*, (l.at AT TIME ZONE ag.timezone)::date::text AS day
         FROM (${LINE_SELECT} WHERE ${ids ? 'pc.id = ANY($1::uuid[])' : 'pc.batch_id = $1'}) l, agency ag
         WHERE ag.id = $2
         ORDER BY l.last_name, l.first_name, l.id`,
        [ids ?? query.batch, ctx.agencyId],
      );
      if (ids ? lines.length !== ids.length : lines.length === 0) throw notFound('Passport movement');
      const first = lines[0] as Row;
      // Changing shelf is not a hand-over: nobody signs for it.
      if (lines.some((l) => l.action === 'stored')) throw ruleViolation('no_slip', 'Putting a passport away inside the agency is not a hand-over: it has no slip.');
      const same = (key: string) => lines.every((l) => (l[key] ?? '').toString().toLowerCase() === (first[key] ?? '').toString().toLowerCase());
      const mixed = ['action', 'counterparty', 'day'].filter((key) => !same(key));
      if (mixed.length > 0) {
        throw ruleViolation('slip_mixed', 'A slip covers one hand-over: the same movement, with the same counterparty, on the same day.', { differs: mixed });
      }
      const agency = await ctx.db.one('SELECT legal_name, trade_name, licence_type, licence_no, city, address, phone, email FROM agency WHERE id = $1', [ctx.agencyId], 'Agency');
      const signers = [...new Map(lines.filter((l) => l.user_id).map((l) => [l.user_id as string, { id: l.user_id as string, full_name: l.user_name as string | null }])).values()];
      return {
        agency,
        batch_id: lines.every((l) => l.batch_id && l.batch_id === first.batch_id) ? first.batch_id : null,
        action: first.action,
        // Who hands over and who receives, for the two signature boxes of the slip.
        direction: INCOMING.includes(first.action) ? 'incoming' : 'outgoing',
        counterparty: first.counterparty,
        location: same('location') ? first.location : null,
        date: first.day,
        handled_by: signers,
        passports: lines.map((l) => ({
          passport_custody_id: l.id,
          person_id: l.person_id,
          first_name: l.first_name,
          last_name: l.last_name,
          first_name_ar: l.first_name_ar,
          last_name_ar: l.last_name_ar,
          nationality: l.nationality,
          passport_no: l.passport_no,
          passport_expires_on: l.passport_expires_on,
          booking_ref: l.booking_ref,
          at: l.at,
          note: l.note,
        })),
        total: lines.length,
      };
    },
  });
}
