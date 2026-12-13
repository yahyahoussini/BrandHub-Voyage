// Pieces the quality routes share: closed lists that live only in the schema, the agency's calendar day,
// and the text of the message an agent sends with a feedback link.
import type { Locale } from '@voyage/shared';
import type { Db } from '../../core/db';

// Identical to the CHECK constraints of 0010_quality.sql (these lists are not in @voyage/shared).
export const SENT_VIA = ['whatsapp', 'sms', 'email', 'printed', 'other'] as const;
export type SentVia = (typeof SENT_VIA)[number];

export const REVIEW_STATUSES = ['pending', 'published', 'hidden'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const INCIDENT_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INVITATION_STATES = ['sent', 'used', 'expired'] as const;

/** A feedback link stops working this long after it was issued. */
export const INVITATION_TTL_DAYS = 60;

/** State of an invitation row aliased `fi`, as the staff list shows it. */
export const INVITATION_STATE_SQL = `CASE WHEN fi.used_at IS NOT NULL THEN 'used' WHEN fi.expires_at <= now() THEN 'expired' ELSE 'sent' END`;

/** What a booking is called in front of the customer: the departure's title, else the destination typed on the file. */
export const TRIP_LABEL_SQL = `coalesce(d.title, nullif(btrim(b.destination_label), ''))`;

/** The agency's time zone and its calendar day: "after the return date" is judged on the agency's clock, not the server's. */
export async function agencyToday(db: Db, agencyId: string): Promise<{ tz: string; today: string }> {
  return db.one<{ tz: string; today: string }>(`SELECT a.timezone AS tz, (now() AT TIME ZONE a.timezone)::date AS today FROM agency a WHERE a.id = $1`, [agencyId], 'Agency');
}

/** `AND column falls on a day between from and to (inclusive) of the agency's calendar`. Pushes its parameters. */
export function dayRangeClause(column: string, params: unknown[], tz: string, from: string | undefined, to: string | undefined): string {
  let sql = '';
  if (from) {
    params.push(from, tz);
    sql += ` AND ${column} >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length}::text)`;
  }
  if (to) {
    params.push(to, tz);
    sql += ` AND ${column} < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length}::text)`;
  }
  return sql;
}

/** Escapes what the user typed so it is searched literally inside a LIKE pattern. */
export function likePattern(text: string): string {
  return `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

interface MessagePerson {
  first_name: string | null;
  phone: string | null;
  phone2: string | null;
  whatsapp: string | null;
  email: string | null;
}

/** message_log has no 'printed' channel: a printed link is logged under 'other'. */
function messageChannel(sentVia: SentVia | null): 'whatsapp' | 'sms' | 'email' | 'other' {
  return sentVia === 'whatsapp' || sentVia === 'sms' || sentVia === 'email' ? sentVia : 'other';
}

function messageAddress(sentVia: SentVia | null, person: MessagePerson): string {
  const first = (...values: (string | null)[]) => values.find((v) => v && v.trim() !== '')?.trim() ?? '';
  if (sentVia === 'whatsapp') return first(person.whatsapp, person.phone, person.phone2);
  if (sentVia === 'sms') return first(person.phone, person.phone2, person.whatsapp);
  if (sentVia === 'email') return first(person.email);
  return first(person.phone, person.whatsapp, person.email);
}

/**
 * The message the agent sends by hand. `{link}` stays a placeholder: the raw token is never written anywhere,
 * so the screen puts the real address in just before the agent copies the text.
 */
export function invitationMessage(input: { locale: Locale; tradeName: string; tripLabel: string | null; sentVia: SentVia | null; person: MessagePerson }): {
  channel: 'whatsapp' | 'sms' | 'email' | 'other';
  to_address: string;
  body: string;
} {
  const name = input.person.first_name?.trim() ?? '';
  const trip = input.tripLabel?.trim() ?? '';
  let body: string;
  if (input.locale === 'ar') {
    body = `السلام عليكم${name ? ` ${name}` : ''}، شكرا لسفركم مع ${input.tradeName}. ${trip ? `رأيكم في «${trip}» يهمنا` : 'رأيكم يهمنا'}: {link}`;
  } else if (input.locale === 'en') {
    body = `Hello${name ? ` ${name}` : ''}, thank you for travelling with ${input.tradeName}. ${trip ? `Tell us how "${trip}" went` : 'Tell us how your trip went'}: {link}`;
  } else {
    body = `Bonjour${name ? ` ${name}` : ''}, merci d'avoir voyagé avec ${input.tradeName}. ${trip ? `Votre avis sur « ${trip} » nous aide à nous améliorer` : 'Votre avis nous aide à nous améliorer'} : {link}`;
  }
  return { channel: messageChannel(input.sentVia), to_address: messageAddress(input.sentVia, input.person), body };
}
