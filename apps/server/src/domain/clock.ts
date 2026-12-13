// The agency's own day. An agency in Casablanca is one hour ahead of UTC for part of the year: between midnight and
// 01:00 its "today" is not the server's. Due dates, overdue marks and "today's departures" all go by this clock.
import type { Db } from '../core/db';

export interface AgencyClock {
  /** IANA time zone name, e.g. Africa/Casablanca. */
  tz: string;
  /** The agency's current day as YYYY-MM-DD. */
  today: string;
}

export async function agencyClock(db: Db, agencyId: string): Promise<AgencyClock> {
  const row = await db.one<{ tz: string; today: string }>(
    `SELECT timezone AS tz, to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today FROM agency WHERE id = $1`,
    [agencyId],
    'Agency',
  );
  return row;
}

export async function agencyToday(db: Db, agencyId: string): Promise<string> {
  return (await agencyClock(db, agencyId)).today;
}
