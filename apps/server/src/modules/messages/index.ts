// Module "messages": the WhatsApp messages an agent sends a customer by hand. The system writes the text (missing
// papers, balance due, meeting invitation, programme, visa ready), the agent opens WhatsApp on the customer's number
// with the text typed in and presses send there. No provider account: nothing leaves the server. What the system
// keeps is that the message was opened, by whom and when, on the person's history.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import { LOCALES, type Locale, WHATSAPP_BODY_MAX, WHATSAPP_KIND_PERMISSIONS, WHATSAPP_MESSAGE_KINDS, type WhatsappMessageKind, whatsappText } from '@voyage/shared';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { forbidden, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, branchClause, route, zDate, zId, zIdParams, zListQuery } from '../../core/http';
import { type MeetingInput, allowedDigits, loadSubjects, prepareMessages } from './compose';

const READERS = ['visa.read', 'bookings.read', 'departures.read'] as const;

const zKind = z.enum(WHATSAPP_MESSAGE_KINDS);
const zMeeting = {
  meeting_date: zDate.optional(),
  meeting_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected a time as HH:MM')
    .optional(),
  meeting_place: z.string().trim().min(1).max(200).optional(),
};

const KIND_FR: Record<WhatsappMessageKind, string> = {
  missing_documents: 'documents manquants',
  balance_due: 'solde à régler',
  meeting_invitation: 'invitation à la réunion',
  programme: 'programme',
  visa_ready: 'visa prêt',
};

/** A kind is prepared by those who already see what it says: the visa desk its papers, the file's readers its balance. */
function requireKind(ctx: Ctx, kind: WhatsappMessageKind): void {
  if (!WHATSAPP_KIND_PERMISSIONS[kind].some((permission) => ctx.can(permission))) throw forbidden();
}

const meetingOf = (query: { meeting_date?: string; meeting_time?: string; meeting_place?: string }): MeetingInput => ({
  date: query.meeting_date,
  time: query.meeting_time,
  place: query.meeting_place,
});

const openedKey = (personId: string, bookingId: string): string => `${personId}:${bookingId}`;

/** Who last opened this kind of message for each person on each file, and how many times it was opened. */
async function lastOpened(ctx: Ctx, kind: WhatsappMessageKind, bookingIds: string[]): Promise<Map<string, { at: Date; user_name: string | null; count: number }>> {
  if (bookingIds.length === 0) return new Map();
  const rows = await ctx.db.query(
    `SELECT DISTINCT ON (m.person_id, m.booking_id) m.person_id, m.booking_id, m.created_at, u.full_name AS user_name,
            count(*) OVER (PARTITION BY m.person_id, m.booking_id)::int AS count
     FROM message_log m
     LEFT JOIN app_user u ON u.id = m.created_by
     WHERE m.channel = 'whatsapp' AND m.template = $1 AND m.booking_id = ANY($2::uuid[]) AND m.person_id IS NOT NULL
     ORDER BY m.person_id, m.booking_id, m.created_at DESC`,
    [kind, bookingIds],
  );
  return new Map(rows.map((row) => [openedKey(row.person_id, row.booking_id), { at: row.created_at, user_name: row.user_name, count: row.count }]));
}

export default async function messagesModule(app: FastifyInstance): Promise<void> {
  // One person's message, ready to open. Records nothing: looking at a text is not sending it.
  route(app, {
    method: 'GET',
    url: '/whatsapp-messages/prepare',
    permission: [...READERS],
    query: z.object({
      kind: zKind,
      locale: z.enum(LOCALES).optional(),
      person_id: zId,
      booking_id: zId.optional(),
      departure_id: zId.optional(),
      ...zMeeting,
    }),
    handler: async (ctx, { query }) => {
      requireKind(ctx, query.kind);
      const locale: Locale = query.locale ?? ctx.agency.default_locale;
      const person = await ctx.db.get('person', query.person_id, 'Person');
      const subjects = await loadSubjects(ctx, query.kind, { personId: query.person_id, bookingId: query.booking_id, departureId: query.departure_id });
      const chosen = subjects[0];
      const prepared = chosen ? (await prepareMessages(ctx, query.kind, locale, [chosen], meetingOf(query)))[0]! : null;
      const opened = prepared ? await lastOpened(ctx, query.kind, [prepared.booking_id]) : new Map();
      return {
        kind: query.kind,
        locale,
        person: { id: person.id, first_name: person.first_name, last_name: person.last_name, first_name_ar: person.first_name_ar, last_name_ar: person.last_name_ar },
        text: whatsappText(ctx.settings.whatsapp_templates, query.kind, locale),
        // null: the person is on no open file this kind of message could be about.
        message: prepared ? { ...prepared, last_opened: opened.get(openedKey(prepared.person_id, prepared.booking_id)) ?? null } : null,
        // The person's other files, when there are several: the screen lets the agent say which one the message is about.
        choices: subjects.map((row) => ({
          booking_id: row.booking_id,
          booking_ref: row.booking_ref,
          trip_label: (locale === 'ar' && row.title_ar) || row.title || row.destination_label || null,
          departs_on: row.departs_on ?? row.travel_start ?? null,
        })),
      };
    },
  });

  // A whole departure: one line per traveller (per file for a balance), each with its text and whether it was opened.
  route(app, {
    method: 'GET',
    url: '/whatsapp-messages/departure/:id',
    permission: [...READERS],
    params: zIdParams,
    query: z.object({ kind: zKind, locale: z.enum(LOCALES).optional(), ...zMeeting }),
    handler: async (ctx, { params, query }) => {
      requireKind(ctx, query.kind);
      const locale: Locale = query.locale ?? ctx.agency.default_locale;
      const sqlParams: unknown[] = [params.id];
      const departure = await ctx.db.maybeOne(
        `SELECT d.id, d.code, d.title, d.title_ar, d.departs_on, d.returns_on, d.documents_deadline, d.meeting_point, d.status
         FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', sqlParams)}`,
        sqlParams,
      );
      if (!departure) throw notFound('Departure');
      const subjects = await loadSubjects(ctx, query.kind, { departureId: params.id });
      const prepared = await prepareMessages(ctx, query.kind, locale, subjects, meetingOf(query));
      const opened = await lastOpened(ctx, query.kind, [...new Set(prepared.map((row) => row.booking_id))]);
      const rows = prepared.map((row) => ({ ...row, last_opened: opened.get(openedKey(row.person_id, row.booking_id)) ?? null }));
      const concerned = rows.filter((row) => row.applies);
      return {
        kind: query.kind,
        locale,
        departure,
        text: whatsappText(ctx.settings.whatsapp_templates, query.kind, locale),
        rows,
        counts: {
          total: rows.length,
          concerned: concerned.length,
          without_number: concerned.filter((row) => row.recipient === null).length,
          opened: concerned.filter((row) => row.last_opened !== null).length,
        },
      };
    },
  });

  // The person's history: every message opened for them, newest first.
  route(app, {
    method: 'GET',
    url: '/whatsapp-messages',
    permission: 'crm.read',
    query: zListQuery.extend({ person_id: zId }),
    handler: async (ctx, { query }) => {
      await ctx.db.get('person', query.person_id, 'Person');
      const rows = await ctx.db.query(
        `SELECT m.id, m.template AS kind, m.locale, m.to_address, m.body, m.status, m.created_at, m.created_by, u.full_name AS user_name,
                m.booking_id, b.ref AS booking_ref, m.departure_id, d.title AS departure_title, d.title_ar AS departure_title_ar, d.code AS departure_code,
                count(*) OVER ()::int AS total
         FROM message_log m
         LEFT JOIN app_user u ON u.id = m.created_by
         LEFT JOIN booking b ON b.id = m.booking_id
         LEFT JOIN departure d ON d.id = m.departure_id
         WHERE m.person_id = $1 AND m.channel = 'whatsapp'
         ORDER BY m.created_at DESC, m.id
         LIMIT $2 OFFSET $3`,
        [query.person_id, query.limit, query.offset],
      );
      const total = rows[0]?.total ?? 0;
      return { rows: rows.map(({ total: _total, ...row }: Row) => row), total };
    },
  });

  // The agent pressed "open WhatsApp". The line says the message was opened with this text, not that it was sent
  // or read: only WhatsApp knows that.
  route(app, {
    method: 'POST',
    url: '/whatsapp-messages',
    permission: [...READERS],
    body: z.strictObject({
      kind: zKind,
      locale: z.enum(LOCALES),
      person_id: zId,
      booking_id: zId,
      /** Digits as they go after wa.me/: country code first, no "+". */
      to: z.string().regex(/^\d{8,15}$/, 'Expected 8 to 15 digits'),
      body: z.string().trim().min(1).max(WHATSAPP_BODY_MAX),
    }),
    handler: async (ctx, { body }) => {
      requireKind(ctx, body.kind);
      const subject = (await loadSubjects(ctx, body.kind, { personId: body.person_id, bookingId: body.booking_id }))[0];
      if (!subject) throw ruleViolation('not_on_file', 'This person is not on this file, or the file is not open');
      // The history must not say "written to Mr X" on a number that is not his: only the person's own numbers,
      // or those of the customer of the file, are recorded.
      if (!allowedDigits(subject).includes(body.to)) throw ruleViolation('unknown_number', 'This number is neither the person’s nor the customer’s');
      const message = await ctx.db.insert('message_log', {
        channel: 'whatsapp',
        to_address: `+${body.to}`,
        template: body.kind,
        body: body.body,
        status: 'prepared',
        entity_type: 'person',
        entity_id: body.person_id,
        person_id: body.person_id,
        booking_id: subject.booking_id,
        departure_id: subject.departure_id,
        locale: body.locale,
        created_by: ctx.userId,
      });
      await ctx.audit('whatsapp.opened', 'person', body.person_id, `Message WhatsApp ouvert (${KIND_FR[body.kind]}) — ${subject.booking_ref}`, {
        kind: body.kind,
        booking_id: subject.booking_id,
        departure_id: subject.departure_id,
        locale: body.locale,
        message_id: message.id,
      });
      return { ...message, kind: body.kind, user_name: ctx.user.full_name };
    },
  });
}
