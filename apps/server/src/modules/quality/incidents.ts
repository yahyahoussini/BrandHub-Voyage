// Incidents: what went wrong before, during or after a trip, who handles it and how it ended.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { INCIDENT_CATEGORIES, INCIDENT_SEVERITIES } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zDate, zDateTime, zId, zIdParams, zListQuery, zMoney, zOptText, zQueryBool } from '../../core/http';
import { nextRef } from '../../domain/sequence';
import { raiseWorkItem, resolveWorkItems } from '../../domain/work-items';
import { INCIDENT_STATUSES, type IncidentStatus, likePattern } from './shared';

const CRITICAL_WORK_ITEM = 'incident_critical';

// open → in_progress → resolved → closed; a resolved incident may be reopened; a closed one is final.
const TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  open: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress', 'open'],
  closed: [],
};

// occurred_on and occurred_time are occurred_at read on the agency's clock: what the person who was there would say.
const INCIDENT_SELECT = `
  SELECT i.*, to_char(i.occurred_at AT TIME ZONE a.timezone, 'YYYY-MM-DD') AS occurred_on,
         to_char(i.occurred_at AT TIME ZONE a.timezone, 'HH24:MI') AS occurred_time, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, b.ref AS booking_ref, s.name AS supplier_name,
         nullif(btrim(coalesce(tp.first_name, '') || ' ' || coalesce(tp.last_name, '')), '') AS traveller_name,
         ua.full_name AS assigned_to_name, ur.full_name AS reported_by_name
  FROM incident i
  JOIN agency a ON a.id = i.agency_id
  LEFT JOIN departure d ON d.id = i.departure_id
  LEFT JOIN booking b ON b.id = i.booking_id
  LEFT JOIN supplier s ON s.id = i.supplier_id
  LEFT JOIN booking_traveller bt ON bt.id = i.booking_traveller_id
  LEFT JOIN person tp ON tp.id = bt.person_id
  LEFT JOIN app_user ua ON ua.id = i.assigned_to
  LEFT JOIN app_user ur ON ur.id = i.reported_by`;

const zClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected a time as HH:MM');

const incidentFields = {
  category: z.enum(INCIDENT_CATEGORIES),
  severity: z.enum(INCIDENT_SEVERITIES),
  title: z.string().trim().min(1).max(200),
  description: zOptText,
  departure_id: zId.nullish(),
  booking_id: zId.nullish(),
  booking_traveller_id: zId.nullish(),
  supplier_id: zId.nullish(),
  occurred_at: zDateTime,
  /** The day and the time on the agency's clock, in place of occurred_at. */
  occurred_on: zDate,
  occurred_time: zClockTime,
  assigned_to: zId.nullish(),
  cost_minor: zMoney.nullish(),
};

const createBody = z.strictObject({
  ...incidentFields,
  severity: incidentFields.severity.default('medium'),
  occurred_at: zDateTime.optional(),
  occurred_on: zDate.optional(),
  occurred_time: zClockTime.optional(),
});
const patchBody = z.strictObject({ ...incidentFields, resolution: zOptText }).partial();

interface Moment {
  occurred_at?: string;
  occurred_on?: string;
  occurred_time?: string;
}

/**
 * When it happened, as one instant. A screen sends the day and the time the way the agency reads them (occurred_on,
 * occurred_time): the server places them in the agency's time zone, so a phone set to another zone cannot shift the
 * record. A program may send the exact instant instead (occurred_at). Sending both would leave two answers.
 * `known` is the instant already on record: the half that is not sent is kept from it. A new incident with a day and
 * no time is filed at 00:00; with a time and no day, today.
 */
async function occurredAt(ctx: Ctx, body: Moment, known: Date | null): Promise<Date | string | undefined> {
  if (body.occurred_on === undefined && body.occurred_time === undefined) return body.occurred_at;
  if (body.occurred_at !== undefined) throw badRequest('Send occurred_at, or occurred_on with occurred_time, not both', { field: 'occurred_at' });
  const time = body.occurred_time ?? (known ? null : '00:00');
  const row = await ctx.db.one<{ at: Date }>(
    `SELECT ((coalesce($2::date, ($4::timestamptz AT TIME ZONE timezone)::date) + coalesce($3::time, ($4::timestamptz AT TIME ZONE timezone)::time)) AT TIME ZONE timezone) AS at
     FROM agency WHERE id = $1`,
    [ctx.agencyId, body.occurred_on ?? null, time, known ?? ctx.now],
    'Agency',
  );
  return row.at;
}

interface Links {
  departure_id: string | null;
  booking_id: string | null;
  booking_traveller_id: string | null;
  supplier_id: string | null;
  assigned_to: string | null;
}

/**
 * Checks every link the request sets and completes the chain traveller → booking → departure.
 * Foreign keys alone are not enough: they do not see row-level security, so an id from another agency must be refused here.
 */
async function resolveLinks(ctx: Ctx, input: Partial<Links>, current: Links): Promise<Links> {
  const links: Links = { ...current };
  for (const key of Object.keys(links) as (keyof Links)[]) {
    if (input[key] !== undefined) links[key] = input[key] ?? null;
  }

  if (links.booking_traveller_id) {
    const traveller = await ctx.db.maybeOne('SELECT id, booking_id FROM booking_traveller WHERE id = $1', [links.booking_traveller_id]);
    if (!traveller) throw notFound('Traveller');
    if (!links.booking_id) links.booking_id = traveller.booking_id;
    else if (links.booking_id !== traveller.booking_id) throw ruleViolation('link_mismatch', 'This traveller is not on this booking');
  }
  if (links.booking_id) {
    const booking = await ctx.db.maybeOne('SELECT id, departure_id FROM booking WHERE id = $1', [links.booking_id]);
    if (!booking) throw notFound('Booking');
    if (!links.departure_id) links.departure_id = booking.departure_id ?? null;
    else if (booking.departure_id && links.departure_id !== booking.departure_id) throw ruleViolation('link_mismatch', 'This booking is not on this departure');
  }
  if (links.departure_id && !(await ctx.db.find('departure', links.departure_id))) throw notFound('Departure');
  if (links.supplier_id && !(await ctx.db.find('supplier', links.supplier_id))) throw notFound('Supplier');
  if (links.assigned_to && input.assigned_to !== undefined) {
    const user = await ctx.db.maybeOne('SELECT id FROM app_user WHERE id = $1 AND is_active', [links.assigned_to]);
    if (!user) throw notFound('User');
  }
  return links;
}

/** A critical incident that is not yet resolved sits at the top of the to-do list; anything else does not. */
async function syncCriticalWorkItem(ctx: Ctx, incident: Row): Promise<void> {
  const needsAttention = incident.severity === 'critical' && (incident.status === 'open' || incident.status === 'in_progress');
  if (!needsAttention) {
    await resolveWorkItems(ctx.db, CRITICAL_WORK_ITEM, incident.id, ctx.userId);
    return;
  }
  const itemId = await raiseWorkItem(ctx.db, {
    kind: CRITICAL_WORK_ITEM,
    title: `Incident critique ${incident.ref} — ${incident.title}`,
    detail: incident.description ?? null,
    entity_type: 'incident',
    entity_id: incident.id,
    due_at: ctx.now,
    priority: 'urgent',
    assigned_to: incident.assigned_to ?? null,
    created_by: ctx.userId,
  });
  // The open item follows the incident when it is handed to someone else.
  await ctx.db.exec('UPDATE work_item SET assigned_to = $2 WHERE id = $1 AND assigned_to IS DISTINCT FROM $2', [itemId, incident.assigned_to ?? null]);
}

export function registerIncidentRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/incidents',
    permission: 'quality.read',
    query: zListQuery.extend({
      status: z.enum(INCIDENT_STATUSES).optional(),
      /** true = open or in progress; false = resolved or closed. */
      active: zQueryBool.optional(),
      severity: z.enum(INCIDENT_SEVERITIES).optional(),
      category: z.enum(INCIDENT_CATEGORIES).optional(),
      departure_id: zId.optional(),
      booking_id: zId.optional(),
      supplier_id: zId.optional(),
      assigned_to: zId.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      const equals: [string, unknown][] = [
        ['i.status', query.status],
        ['i.severity', query.severity],
        ['i.category', query.category],
        ['i.departure_id', query.departure_id],
        ['i.booking_id', query.booking_id],
        ['i.supplier_id', query.supplier_id],
        ['i.assigned_to', query.assigned_to],
      ];
      for (const [column, value] of equals) {
        if (value === undefined) continue;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      }
      if (query.active !== undefined) where += ` AND i.status ${query.active ? 'IN' : 'NOT IN'} ('open', 'in_progress')`;
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(i.ref) LIKE $${params.length} OR lower(i.title) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM incident i ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${INCIDENT_SELECT} ${where} ORDER BY i.occurred_at DESC, i.ref DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/incidents/:id',
    permission: 'quality.read',
    params: zIdParams,
    handler: async (ctx, { params }) => ctx.db.one(`${INCIDENT_SELECT} WHERE i.id = $1`, [params.id], 'Incident'),
  });

  route(app, {
    method: 'POST',
    url: '/incidents',
    permission: 'quality.write',
    body: createBody,
    handler: async (ctx, { body }) => {
      const links = await resolveLinks(ctx, body, { departure_id: null, booking_id: null, booking_traveller_id: null, supplier_id: null, assigned_to: null });
      const incident = await ctx.db.insert('incident', {
        ref: await nextRef(ctx.db, 'incident', 'INC'),
        ...links,
        category: body.category,
        severity: body.severity,
        title: body.title,
        description: body.description ?? null,
        occurred_at: await occurredAt(ctx, body, null),
        cost_minor: body.cost_minor ?? null,
        reported_by: ctx.userId,
      });
      await syncCriticalWorkItem(ctx, incident);
      await ctx.audit('incident.created', 'incident', incident.id, `${incident.ref} — ${incident.title}`, { category: incident.category, severity: incident.severity });
      return ctx.db.one(`${INCIDENT_SELECT} WHERE i.id = $1`, [incident.id], 'Incident');
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/incidents/:id',
    permission: 'quality.write',
    params: zIdParams,
    body: patchBody,
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.maybeOne('SELECT * FROM incident WHERE id = $1 FOR UPDATE', [params.id]);
      if (!current) throw notFound('Incident');
      if (current.status === 'closed') throw ruleViolation('incident_closed', 'A closed incident can no longer be changed');
      if (body.resolution !== undefined && current.status !== 'resolved') {
        throw ruleViolation('bad_status', 'The resolution is written when the incident is resolved: use the status action', { status: current.status });
      }
      if (body.resolution === null && current.status === 'resolved') throw ruleViolation('resolution_required', 'A resolved incident keeps its resolution');

      const links = await resolveLinks(ctx, body, {
        departure_id: current.departure_id,
        booking_id: current.booking_id,
        booking_traveller_id: current.booking_traveller_id,
        supplier_id: current.supplier_id,
        assigned_to: current.assigned_to,
      });
      const incident = await ctx.db.update(
        'incident',
        params.id,
        {
          ...links,
          category: body.category,
          severity: body.severity,
          title: body.title,
          description: body.description,
          occurred_at: await occurredAt(ctx, body, current.occurred_at),
          cost_minor: body.cost_minor,
          resolution: body.resolution,
        },
        'Incident',
      );
      await syncCriticalWorkItem(ctx, incident);
      await ctx.audit('incident.updated', 'incident', incident.id, `${incident.ref} modifié`, { changed: Object.keys(body) });
      return ctx.db.one(`${INCIDENT_SELECT} WHERE i.id = $1`, [incident.id], 'Incident');
    },
  });

  route(app, {
    method: 'POST',
    url: '/incidents/:id/status',
    permission: 'quality.write',
    params: zIdParams,
    body: z.strictObject({ to: z.enum(INCIDENT_STATUSES), resolution: zOptText }),
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.maybeOne('SELECT * FROM incident WHERE id = $1 FOR UPDATE', [params.id]);
      if (!current) throw notFound('Incident');
      const from = current.status as IncidentStatus;
      if (!TRANSITIONS[from].includes(body.to)) {
        throw ruleViolation('bad_status', `An incident that is ${from} cannot become ${body.to}`, { from, to: body.to, allowed: TRANSITIONS[from] });
      }
      const patch: Row = { status: body.to };
      if (body.to === 'resolved') {
        if (!body.resolution) throw ruleViolation('resolution_required', 'Say how the incident was resolved');
        patch.resolution = body.resolution;
        patch.resolved_at = ctx.now;
      } else if (from === 'resolved' && body.to !== 'closed') {
        // Reopened: it is no longer resolved, so the old answer leaves the record (the journal keeps it).
        patch.resolution = null;
        patch.resolved_at = null;
      }
      const incident = await ctx.db.update('incident', params.id, patch, 'Incident');
      await syncCriticalWorkItem(ctx, incident);
      await ctx.audit('incident.status_changed', 'incident', incident.id, `${incident.ref} : ${from} → ${body.to}`, {
        from,
        to: body.to,
        ...(body.to === 'resolved' ? { resolution: body.resolution } : {}),
        ...(patch.resolution === null ? { previous_resolution: current.resolution } : {}),
      });
      return ctx.db.one(`${INCIDENT_SELECT} WHERE i.id = $1`, [incident.id], 'Incident');
    },
  });
}
