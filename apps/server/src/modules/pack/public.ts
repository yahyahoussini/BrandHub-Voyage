// The page a badge's QR code opens: how to reach the agency, and for the time of the trip, the guides and the hotels of
// that departure. Anyone holding a badge (or finding a lost one) can open it, so it shows no traveller, no passport,
// no visa and no booking. The key is looked up on the owner connection; the rest runs inside the agency's own tenant.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withOwner, withTenant } from '../../core/db';
import { notFound } from '../../core/errors';
import { publicRoute, systemCtx } from '../../core/http';

/** Public pages exist only for agencies in service: a suspended or closed agency answers "not found". */
const LIVE_AGENCY = `a.status IN ('trial', 'active')`;

/** After the return, the departure's part of the page stays this many days (a late question, a lost bag); then only the agency remains. */
export const CONTACT_DAYS_AFTER_RETURN = 30;

/** The people who lead the group, in the order a traveller would call them. */
const LEADING_ORDER = ['group_leader', 'mourchid', 'guide'];

// Any text is accepted so that a damaged code answers "not found" like an unknown one.
const keyParams = z.object({ key: z.string().min(1).max(100) });

export function registerContactRoutes(app: FastifyInstance): void {
  publicRoute(app, {
    method: 'GET',
    url: '/public/departures/:key/contact',
    params: keyParams,
    handler: async ({ params }) => {
      const found = await withOwner((db) =>
        db.maybeOne<{ id: string; agency_id: string }>(
          `SELECT d.id, d.agency_id FROM departure d JOIN agency a ON a.id = d.agency_id WHERE d.contact_key = $1 AND ${LIVE_AGENCY}`,
          [params.key],
        ),
      );
      if (!found) throw notFound('Contact page');
      return withTenant(found.agency_id, null, async (db) => {
        const work = await systemCtx(db, found.agency_id);
        const pack = work.settings.pilgrim_pack;
        const agency = await db.one(`SELECT trade_name, phone, email, website, city, default_locale FROM agency WHERE id = $1`, [found.agency_id], 'Agency');
        const departure = await db.one(
          `SELECT d.title, d.title_ar, d.status, to_char(d.departs_on, 'YYYY-MM-DD') AS departs_on, to_char(d.returns_on, 'YYYY-MM-DD') AS returns_on,
                  (d.status <> 'cancelled' AND (now() AT TIME ZONE a.timezone)::date <= d.returns_on + $2::int) AS is_current
           FROM departure d JOIN agency a ON a.id = d.agency_id WHERE d.id = $1`,
          [found.id, CONTACT_DAYS_AFTER_RETURN],
          'Departure',
        );
        const contact = {
          agency: { trade_name: agency.trade_name, phone: agency.phone, email: agency.email, website: agency.website, city: agency.city, default_locale: agency.default_locale },
          emergency_phone: pack.emergency_phone,
          useful_phones: pack.useful_phones,
        };
        if (!departure.is_current) return { ...contact, departure: null };

        // The phone typed on the assignment for this trip, never a private number from a user or a customer file.
        const guides = await db.query(
          `SELECT st.role, st.phone, coalesce(st.full_name, u.full_name, nullif(concat_ws(' ', p.first_name, p.last_name), '')) AS name
           FROM departure_staff st
           LEFT JOIN app_user u ON u.id = st.user_id
           LEFT JOIN person p ON p.id = st.person_id
           WHERE st.departure_id = $1 AND st.role = ANY($2::text[])
           ORDER BY array_position($2::text[], st.role), st.created_at, st.id`,
          [found.id, LEADING_ORDER],
        );
        const hotels = await db.query(
          `SELECT DISTINCT ON (st.city, h.id) st.city, h.name, h.address, h.map_url, min(st.check_in) OVER (PARTITION BY st.city, h.id) AS first_night
           FROM departure_stay st JOIN hotel h ON h.id = st.hotel_id
           WHERE st.departure_id = $1
           ORDER BY st.city, h.id`,
          [found.id],
        );
        // First night first; two hotels of one city from the same night by name, so the page reads the same on every visit.
        const night = (value: unknown) => (value instanceof Date ? value.getTime() : new Date(String(value)).getTime());
        hotels.sort((a, b) => night(a.first_night) - night(b.first_night) || String(a.city).localeCompare(String(b.city)) || String(a.name).localeCompare(String(b.name)));
        return {
          ...contact,
          departure: {
            title: departure.title,
            title_ar: departure.title_ar,
            departs_on: departure.departs_on,
            returns_on: departure.returns_on,
            guides: guides.map((g) => ({ role: g.role, name: g.name, phone: g.phone })),
            hotels: hotels.map((h) => ({ city: h.city, name: h.name, address: h.address, map_url: h.map_url })),
          },
        };
      });
    },
  });
}
