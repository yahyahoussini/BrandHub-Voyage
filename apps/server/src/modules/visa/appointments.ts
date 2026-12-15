// Appointments at a visa centre (TLScontact, VFS Global, BLS, a consulate): the day and hour the traveller is expected,
// the papers to bring, and what happened. A case holds at most one booked appointment at a time; the earlier ones stay
// as its history (attended, missed, cancelled).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zDate, zIdParams } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { loadCase } from './cases';
import { displayName, isLiveTraveller } from './shared';

export const APPOINTMENT_OUTCOMES = ['booked', 'attended', 'missed', 'cancelled'] as const;
export type AppointmentOutcome = (typeof APPOINTMENT_OUTCOMES)[number];

const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give the hour as HH:MM');
const zOptional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === '' ? null : v));
const zDocuments = z.array(z.string().trim().min(1).max(200)).max(30);

const createBody = z.strictObject({
  centre: z.string().trim().min(1).max(120),
  city: zOptional(80),
  on_date: zDate,
  at_time: zTime,
  documents: zDocuments.default([]),
  notes: zOptional(2000),
});
const patchBody = z.strictObject({
  centre: z.string().trim().min(1).max(120).optional(),
  city: zOptional(80).optional(),
  on_date: zDate.optional(),
  at_time: zTime.optional(),
  documents: zDocuments.optional(),
  notes: zOptional(2000).optional(),
});
const outcomeBody = z.strictObject({
  to: z.enum(['attended', 'missed', 'cancelled']),
  note: zOptional(1000).optional(),
});

/** Fields that only make sense while the appointment is still ahead. */
const WHEN_FIELDS = ['centre', 'city', 'on_date', 'at_time'] as const;

function appointmentOut(a: Row) {
  return {
    id: a.id as string,
    visa_case_id: a.visa_case_id as string,
    centre: a.centre as string,
    city: a.city as string | null,
    on_date: a.on_date as string,
    at_time: String(a.at_time).slice(0, 5),
    documents: (a.documents ?? []) as string[],
    outcome: a.outcome as AppointmentOutcome,
    outcome_note: a.outcome_note as string | null,
    outcome_at: a.outcome_at as Date | null,
    outcome_by: a.outcome_by as string | null,
    notes: a.notes as string | null,
    created_by: a.created_by as string | null,
    created_at: a.created_at as Date,
    updated_at: a.updated_at as Date,
  };
}

function assertCaseOpen(c: Row): void {
  if (c.status === 'cancelled') throw ruleViolation('case_closed', 'This visa case is cancelled. Reopen it first.', { visa_case_id: c.id });
  if (!isLiveTraveller(c.traveller_status, c.booking_status)) throw ruleViolation('not_travelling', `${displayName(c)} no longer travels.`, { visa_case_id: c.id });
}

async function listFor(ctx: Ctx, caseId: string) {
  const rows = await ctx.db.query('SELECT * FROM visa_appointment WHERE visa_case_id = $1 ORDER BY on_date DESC, at_time DESC, created_at DESC', [caseId]);
  return rows.map(appointmentOut);
}

/** The appointment with its case, after the case's branch check. */
async function loadAppointment(ctx: Ctx, id: string): Promise<{ a: Row; c: Row }> {
  const a = await ctx.db.maybeOne('SELECT * FROM visa_appointment WHERE id = $1 FOR UPDATE', [id]);
  if (!a) throw notFound('Appointment');
  let c: Row;
  try {
    c = await loadCase(ctx, a.visa_case_id);
  } catch {
    throw notFound('Appointment');
  }
  return { a, c };
}

function label(c: Row, a: Row): string {
  return `Rendez-vous visa de ${displayName(c)} (${c.booking_ref}) : ${a.centre}, ${a.on_date} ${String(a.at_time).slice(0, 5)}`;
}

export function registerAppointmentRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/visa-cases/:id/appointments', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const c = await loadCase(ctx, params.id);
      return { items: await listFor(ctx, c.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/visa-cases/:id/appointments', permission: 'visa.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const c = await loadCase(ctx, params.id, true);
      assertCaseOpen(c);
      const booked = await ctx.db.maybeOne(`SELECT id, on_date FROM visa_appointment WHERE visa_case_id = $1 AND outcome = 'booked'`, [c.id]);
      if (booked) {
        throw ruleViolation('appointment_already_booked', 'This case already has a booked appointment. Record what happened to it, or change it, before booking another.', { appointment_id: booked.id, on_date: booked.on_date });
      }
      const row = await ctx.db.insert('visa_appointment', {
        visa_case_id: c.id,
        centre: body.centre,
        city: body.city ?? null,
        on_date: body.on_date,
        at_time: body.at_time,
        documents: body.documents,
        notes: body.notes ?? null,
        created_by: ctx.userId,
      });
      await ctx.audit('visa_appointment.created', 'visa_appointment', row.id, label(c, row), {
        visa_case_id: c.id,
        centre: row.centre,
        city: row.city,
        on_date: row.on_date,
        at_time: body.at_time,
        documents: body.documents,
      });
      return appointmentOut(row);
    },
  });

  route(app, {
    method: 'PATCH', url: '/visa-appointments/:id', permission: 'visa.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const { a, c } = await loadAppointment(ctx, params.id);
      const patch: Row = {};
      for (const [key, value] of Object.entries(body)) if (value !== undefined) patch[key] = value;
      const before: Row = { ...a, at_time: String(a.at_time).slice(0, 5) };
      const changed = Object.keys(patch).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(patch[k] ?? null));
      if (changed.length === 0) return appointmentOut(a);
      const whenChanged = changed.filter((k) => (WHEN_FIELDS as readonly string[]).includes(k));
      if (whenChanged.length > 0) {
        if (a.outcome !== 'booked') throw ruleViolation('appointment_closed', 'The centre, day and hour of a past appointment stay as they were. Book a new one.', { outcome: a.outcome, fields: whenChanged });
        assertCaseOpen(c);
      }
      const updated = await ctx.db.update('visa_appointment', a.id, Object.fromEntries(changed.map((k) => [k, patch[k]])), 'Appointment');
      await ctx.audit('visa_appointment.updated', 'visa_appointment', a.id, label(c, updated), {
        visa_case_id: c.id,
        changed: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: patch[k] }])),
      });
      return appointmentOut(updated);
    },
  });

  route(app, {
    method: 'POST', url: '/visa-appointments/:id/outcome', permission: 'visa.write', params: zIdParams, body: outcomeBody,
    handler: async (ctx, { params, body }) => {
      const { a, c } = await loadAppointment(ctx, params.id);
      if (a.outcome !== 'booked') throw ruleViolation('appointment_closed', `This appointment is already marked ${a.outcome}.`, { outcome: a.outcome });
      const today = await agencyToday(ctx.db, ctx.agencyId);
      if (body.to !== 'cancelled' && a.on_date > today) {
        throw ruleViolation('appointment_in_future', `The appointment is on ${a.on_date}: say whether the traveller went once the day has come.`, { on_date: a.on_date, today });
      }
      const updated = await ctx.db.update('visa_appointment', a.id, { outcome: body.to, outcome_note: body.note ?? null, outcome_at: new Date(), outcome_by: ctx.userId }, 'Appointment');
      await ctx.audit('visa_appointment.outcome', 'visa_appointment', a.id, `${label(c, a)} : ${body.to}`, {
        visa_case_id: c.id,
        from: 'booked',
        to: body.to,
        note: body.note ?? null,
      });
      return appointmentOut(updated);
    },
  });
}
