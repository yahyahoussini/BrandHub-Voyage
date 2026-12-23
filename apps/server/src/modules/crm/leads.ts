// /leads: prospects before there is a booking — who asked for what, who follows it up and when, and how it ended.
// Leads belong to a branch: a user limited to some branches sees and edits only theirs (and those of no branch).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LEAD_SOURCES, LEAD_STATUSES, type LeadStatus } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, forbidden, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, branchClause, route, zDateTime, zId, zIdParams, zListQuery, zMoney, zQueryBool } from '../../core/http';
import { changedKeys, likeEscape, mustPerson, optText, personName, zOptPhone } from './common';
import { createPerson, newPersonFields } from './persons';

// Identical to the CHECK constraints of lead.interest_kind and lead_activity.kind.
const INTEREST_KINDS = ['umrah', 'organised_tour', 'alacarte', 'umrah_service', 'single_service', 'hajj'] as const;
const ACTIVITY_KINDS = ['call', 'whatsapp', 'visit', 'email', 'note', 'quote_sent'] as const;

const OPEN_STATUSES: LeadStatus[] = ['new', 'contacted', 'quoted'];

// `won` is absent on purpose: a lead is won by attaching its booking, not by saying so.
const TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  new: ['contacted', 'quoted', 'lost'],
  contacted: ['quoted', 'lost'],
  quoted: ['contacted', 'lost'],
  lost: ['contacted'],
  won: [],
};

const zLeadName = z.string().trim().min(1).max(200);

const leadFields = {
  person_id: zId.nullish(),
  phone: zOptPhone,
  interest_kind: z.enum(INTEREST_KINDS).nullish(),
  interest_detail: optText(500),
  departure_id: zId.nullish(),
  pax_count: z.number().int().min(1).max(1000).nullish(),
  budget_minor: zMoney.nullish(),
  source: z.enum(LEAD_SOURCES).optional(),
  assigned_to: zId.nullish(),
  next_action_at: zDateTime.nullish(),
  notes: optText(2000),
  branch_id: zId.nullish(),
};

const leadCreate = z.strictObject({ full_name: zLeadName.optional(), ...leadFields });
const leadPatch = z.strictObject({ full_name: zLeadName.optional(), ...leadFields, booking_id: zId.nullish() });
const statusBody = z.strictObject({ status: z.enum(LEAD_STATUSES), lost_reason: optText(500) });
const activityCreate = z.strictObject({
  kind: z.enum(ACTIVITY_KINDS),
  body: optText(2000),
  at: zDateTime.optional(),
  next_action_at: zDateTime.nullish(),
});
const convertBody = z.strictObject({
  person_id: zId.optional(),
  person: z.strictObject(newPersonFields).optional(),
  force: z.boolean().optional(),
});

const LEAD_SQL = `
  SELECT l.*, u.full_name AS assigned_to_name,
         d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, d.departs_on AS departure_departs_on,
         b.ref AS booking_ref,
         (l.person_id IS NOT NULL AND l.status IN ('new', 'contacted', 'quoted')) AS ready_for_booking,
         (SELECT max(a.at) FROM lead_activity a WHERE a.lead_id = l.id) AS last_activity_at
  FROM lead l
  LEFT JOIN app_user u ON u.id = l.assigned_to
  LEFT JOIN departure d ON d.id = l.departure_id
  LEFT JOIN booking b ON b.id = l.booking_id`;

const ACTIVITY_SQL = `SELECT a.*, u.full_name AS user_name FROM lead_activity a LEFT JOIN app_user u ON u.id = a.user_id`;

/** The stored lead, if it is in one of the caller's branches. `lock` holds it for a change of status. */
async function mustLead(ctx: Ctx, id: string, lock = false): Promise<Row> {
  const params: unknown[] = [id];
  const row = await ctx.db.maybeOne(`SELECT l.* FROM lead l WHERE l.id = $1${branchClause(ctx, 'l.branch_id', params)}${lock ? ' FOR UPDATE' : ''}`, params);
  if (!row) throw notFound('Lead');
  return row;
}

async function readLead(ctx: Ctx, id: string): Promise<Row> {
  return ctx.db.one(`${LEAD_SQL} WHERE l.id = $1`, [id], 'Lead');
}

/** The branch a lead is filed under: the one asked for if the caller works there, else the caller's own. */
async function branchFor(ctx: Ctx, asked: string | null | undefined): Promise<string | null> {
  if (asked) {
    if (!(await ctx.db.maybeOne('SELECT 1 FROM branch WHERE id = $1', [asked]))) throw notFound('Branch');
    if (ctx.branchIds && !ctx.branchIds.includes(asked)) throw forbidden('You do not work in this branch');
    return asked;
  }
  if (!ctx.branchIds) return ctx.user.branch_id;
  return ctx.user.branch_id && ctx.branchIds.includes(ctx.user.branch_id) ? ctx.user.branch_id : (ctx.branchIds[0] ?? null);
}

async function assertAssignee(ctx: Ctx, userId: string): Promise<void> {
  const user = await ctx.db.maybeOne('SELECT is_active FROM app_user WHERE id = $1', [userId]);
  if (!user) throw notFound('User');
  if (!user.is_active) throw ruleViolation('user_inactive', 'A lead cannot be given to a deactivated user');
}

async function assertDeparture(ctx: Ctx, departureId: string): Promise<void> {
  if (!(await ctx.db.maybeOne('SELECT 1 FROM departure WHERE id = $1', [departureId]))) throw notFound('Departure');
}

/** "Fatima Zahra El Amrani" → first name "Fatima", last name the rest. One word is not enough to record a person. */
function splitName(fullName: string): { first_name: string; last_name: string } {
  const words = fullName.trim().split(/\s+/);
  if (words.length < 2) throw ruleViolation('person_name_required', 'Give the first and last name of the person to record');
  return { first_name: words[0] as string, last_name: words.slice(1).join(' ') };
}

export function registerLeadRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/leads',
    permission: 'crm.read',
    query: zListQuery.extend({
      status: z.enum(LEAD_STATUSES).optional(),
      source: z.enum(LEAD_SOURCES).optional(),
      assigned_to: zId.optional(),
      departure_id: zId.optional(),
      person_id: zId.optional(),
      due: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      const add = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      let where = `WHERE true${branchClause(ctx, 'l.branch_id', params)}`;
      if (query.status) where += ` AND l.status = ${add(query.status)}`;
      if (query.source) where += ` AND l.source = ${add(query.source)}`;
      if (query.assigned_to) where += ` AND l.assigned_to = ${add(query.assigned_to)}`;
      if (query.departure_id) where += ` AND l.departure_id = ${add(query.departure_id)}`;
      if (query.person_id) where += ` AND l.person_id = ${add(query.person_id)}`;
      // Follow-ups whose time has come, on leads that are still open.
      if (query.due) where += ` AND l.next_action_at <= ${add(ctx.now)} AND l.status = ANY(${add(OPEN_STATUSES)}::text[])`;
      if (query.q) {
        const like = add(`%${likeEscape(query.q)}%`);
        const digits = query.q.replace(/\D/g, '').replace(/^00/, '').replace(/^212/, '').replace(/^0/, '');
        where += ` AND (l.full_name ILIKE ${like} OR l.interest_detail ILIKE ${like}`;
        if (digits.length >= 4) where += ` OR regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g') LIKE ${add(`%${digits}%`)}`;
        where += ')';
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM lead l ${where}`, params);
      // Open leads first, the soonest follow-up on top; then the closed ones, most recent first.
      const items = await ctx.db.query(
        `${LEAD_SQL} ${where}
         ORDER BY (l.status IN ('won', 'lost')), l.next_action_at ASC NULLS LAST, l.created_at DESC, l.id
         LIMIT ${add(query.limit)} OFFSET ${add(query.offset)}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/leads/:id',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const stored = await mustLead(ctx, params.id);
      return {
        ...(await readLead(ctx, stored.id)),
        person: stored.person_id
          ? await ctx.db.maybeOne('SELECT id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived FROM person WHERE id = $1', [stored.person_id])
          : null,
        activities: await ctx.db.query(`${ACTIVITY_SQL} WHERE a.lead_id = $1 ORDER BY a.at DESC, a.id LIMIT 200`, [stored.id]),
      };
    },
  });

  route(app, {
    method: 'POST',
    url: '/leads',
    permission: 'crm.write',
    body: leadCreate,
    handler: async (ctx, { body }) => {
      const person = body.person_id ? await mustPerson(ctx.db, body.person_id) : null;
      const fullName = body.full_name ?? (person ? personName(person) : null);
      const phone = body.phone ?? person?.phone ?? null;
      if (!fullName) throw badRequest('full_name is required when no person is given');
      // A name alone cannot be called back.
      if (!person && !phone) throw badRequest('phone is required when no person is given');
      if (body.departure_id) await assertDeparture(ctx, body.departure_id);
      if (body.assigned_to) await assertAssignee(ctx, body.assigned_to);

      const row = await ctx.db.insert('lead', {
        ...body,
        full_name: fullName,
        phone,
        branch_id: await branchFor(ctx, body.branch_id),
        assigned_to: body.assigned_to ?? ctx.userId,
        created_by: ctx.userId,
      });
      await ctx.audit('lead.created', 'lead', row.id, row.full_name, { source: row.source, interest_kind: row.interest_kind, person_id: row.person_id });
      return readLead(ctx, row.id);
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/leads/:id',
    permission: 'crm.write',
    params: zIdParams,
    body: leadPatch,
    handler: async (ctx, { params, body }) => {
      const current = await mustLead(ctx, params.id, true);
      const patch: Row = { ...body };
      if (body.person_id && body.person_id !== current.person_id) await mustPerson(ctx.db, body.person_id);
      if (body.departure_id && body.departure_id !== current.departure_id) await assertDeparture(ctx, body.departure_id);
      if (body.assigned_to && body.assigned_to !== current.assigned_to) await assertAssignee(ctx, body.assigned_to);
      if (body.branch_id && body.branch_id !== current.branch_id) await branchFor(ctx, body.branch_id);

      // Attaching the booking is what wins a lead; taking it off again puts the lead back where a booking was being prepared.
      if (body.booking_id && body.booking_id !== current.booking_id) {
        const lookup: unknown[] = [body.booking_id];
        const booking = await ctx.db.maybeOne(`SELECT b.id, b.ref, b.customer_person_id FROM booking b WHERE b.id = $1${branchClause(ctx, 'b.branch_id', lookup)}`, lookup);
        if (!booking) throw notFound('Booking');
        patch.status = 'won';
        patch.lost_reason = null;
        patch.next_action_at = null;
        if (!current.person_id && body.person_id === undefined) patch.person_id = booking.customer_person_id;
      } else if (body.booking_id === null && current.status === 'won') {
        patch.status = 'quoted';
      }

      const row = await ctx.db.update('lead', current.id, patch, 'Lead');
      if (row.status !== current.status) {
        await ctx.audit(row.status === 'won' ? 'lead.won' : 'lead.status_changed', 'lead', row.id, row.full_name, { from: current.status, to: row.status, booking_id: row.booking_id });
      }
      const changed = changedKeys(current, body);
      if (changed.length > 0) await ctx.audit('lead.updated', 'lead', row.id, row.full_name, { changed });
      return readLead(ctx, row.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/leads/:id/status',
    permission: 'crm.write',
    params: zIdParams,
    body: statusBody,
    handler: async (ctx, { params, body }) => {
      const current = await mustLead(ctx, params.id, true);
      const from = current.status as LeadStatus;
      const to = body.status;
      if (to === 'won' && from !== 'won') throw ruleViolation('booking_required', 'A lead is won when its booking is attached to it');
      if (to === 'lost' && !body.lost_reason && from !== 'lost') throw ruleViolation('lost_reason_required', 'Say why the lead is lost');

      if (to === from) {
        // Asking twice is harmless; a lost lead may have its reason corrected.
        if (to === 'lost' && body.lost_reason && body.lost_reason !== current.lost_reason) {
          await ctx.db.update('lead', current.id, { lost_reason: body.lost_reason }, 'Lead');
          await ctx.audit('lead.status_changed', 'lead', current.id, current.full_name, { from, to, lost_reason: body.lost_reason });
        }
        return readLead(ctx, current.id);
      }
      if (!TRANSITIONS[from].includes(to)) throw ruleViolation('bad_status', `A lead cannot go from ${from} to ${to}`, { from, to, allowed: TRANSITIONS[from] });

      const patch: Row = { status: to, lost_reason: to === 'lost' ? body.lost_reason : null };
      // Nothing is due any more on a lead that is lost.
      if (to === 'lost') patch.next_action_at = null;
      await ctx.db.update('lead', current.id, patch, 'Lead');
      await ctx.audit('lead.status_changed', 'lead', current.id, current.full_name, { from, to, ...(to === 'lost' ? { lost_reason: body.lost_reason } : {}) });
      return readLead(ctx, current.id);
    },
  });

  route(app, {
    method: 'GET',
    url: '/leads/:id/activities',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const lead = await mustLead(ctx, params.id);
      const items = await ctx.db.query(`${ACTIVITY_SQL} WHERE a.lead_id = $1 ORDER BY a.at DESC, a.id`, [lead.id]);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST',
    url: '/leads/:id/activities',
    permission: 'crm.write',
    params: zIdParams,
    body: activityCreate,
    handler: async (ctx, { params, body }) => {
      const lead = await mustLead(ctx, params.id, true);
      if (body.kind === 'note' && !body.body) throw badRequest('A note needs its text');
      // An activity is something that happened (a few minutes of clock difference are forgiven).
      if (body.at && new Date(body.at).getTime() > ctx.now.getTime() + 5 * 60_000) throw badRequest('An activity cannot be in the future');

      const activity = await ctx.db.insert('lead_activity', { lead_id: lead.id, kind: body.kind, body: body.body, at: body.at ?? ctx.now, user_id: ctx.userId });

      const patch: Row = {};
      if (body.next_action_at !== undefined) patch.next_action_at = body.next_action_at;
      // Talking to a new lead makes it contacted; sending the quote makes it quoted. Closed leads keep their status.
      if (body.kind === 'quote_sent' && (lead.status === 'new' || lead.status === 'contacted')) patch.status = 'quoted';
      else if (body.kind !== 'note' && lead.status === 'new') patch.status = 'contacted';
      if (Object.keys(patch).length > 0) await ctx.db.update('lead', lead.id, patch, 'Lead');

      await ctx.audit('lead.activity_added', 'lead', lead.id, `${lead.full_name} · ${body.kind}`, { activity_id: activity.id, kind: body.kind, next_action_at: body.next_action_at });
      if (patch.status) await ctx.audit('lead.status_changed', 'lead', lead.id, lead.full_name, { from: lead.status, to: patch.status, by_activity: activity.id });
      return { ...activity, user_name: ctx.user.full_name, lead: await readLead(ctx, lead.id) };
    },
  });

  route(app, {
    method: 'POST',
    url: '/leads/:id/convert',
    permission: 'crm.write',
    params: zIdParams,
    body: convertBody,
    handler: async (ctx, { params, body }) => {
      const lead = await mustLead(ctx, params.id, true);
      if (lead.status === 'won' || lead.status === 'lost') {
        throw ruleViolation('bad_status', lead.status === 'lost' ? 'Reopen the lead before preparing a booking' : 'This lead already has its booking', { from: lead.status });
      }
      if (body.person_id && body.person) throw badRequest('Give either person_id or person, not both');

      let person: Row;
      let created = false;
      if (lead.person_id) {
        // Already linked: converting again only confirms it. Linking to someone else is an edit of the lead, not a conversion.
        if (body.person_id && body.person_id !== lead.person_id) throw ruleViolation('lead_already_linked', 'This lead is already linked to a person', { person_id: lead.person_id });
        person = await mustPerson(ctx.db, lead.person_id);
      } else if (body.person_id) {
        person = await mustPerson(ctx.db, body.person_id);
      } else {
        const fields: Row = body.person ?? splitName(lead.full_name);
        person = await createPerson(
          ctx,
          { ...fields, phone: fields.phone ?? lead.phone, source: fields.source ?? lead.source, branch_id: fields.branch_id ?? lead.branch_id },
          { force: body.force === true },
        );
        created = true;
      }

      const status = lead.status === 'new' ? 'contacted' : lead.status;
      await ctx.db.update('lead', lead.id, { person_id: person.id, status }, 'Lead');
      await ctx.audit('lead.converted', 'lead', lead.id, `${lead.full_name} → ${personName(person)}`, { person_id: person.id, person_created: created });
      if (status !== lead.status) await ctx.audit('lead.status_changed', 'lead', lead.id, lead.full_name, { from: lead.status, to: status });
      return { lead: await readLead(ctx, lead.id), person, person_created: created };
    },
  });
}
