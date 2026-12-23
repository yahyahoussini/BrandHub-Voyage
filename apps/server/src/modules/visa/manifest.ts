// The lists handed to others before a group leaves: the manifest (hotel, guide, Saudi partner) with one line per
// traveller who really travels, and the name list in the form airlines ask.
// Rooms are read from the rooming module's tables: the newest published plan of the stay, nothing when there is none.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound } from '../../core/errors';
import { route, zId, zIdParams } from '../../core/http';
import { csvResponse } from './csv';
import { ageOn, displayName, LIVE_TRAVELLER_SQL, loadDeparture, newestDocumentSql, TRAVELLER_FROM, zExportFormat } from './shared';

/** A plan in one of these states has been published; the newest of them is the one in force. */
const PUBLISHED_PLAN_SQL = `('published','sent_to_hotel','locked')`;

const manifestQuery = z.object({ stay_id: zId.optional(), format: zExportFormat });
const airlineQuery = z.object({ format: zExportFormat });

function fileName(...parts: (string | null | undefined)[]): string {
  const safe = parts
    .filter(Boolean)
    .join('-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${safe || 'export'}.csv`;
}

// $1 = departure, $2 = stay (or null: each traveller's first stay).
const MANIFEST_SQL = `SELECT bt.id AS traveller_id, bt.booking_id, b.ref AS booking_ref, bt.person_id, bt.pax_type, bt.is_lead,
       p.civility, p.sex, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.birth_date, p.nationality, p.phone,
       pass.number AS passport_no, pass.expires_on AS passport_expires_on, pass.surname_latin, pass.given_names_latin,
       visa.visa_no, visa.kind AS visa_kind,
       tier.id AS tier_id, tier.code AS tier_code, tier.name AS tier_name,
       stay.id AS stay_id, stay.city AS stay_city, stay.hotel_name,
       room.label AS room_label, room.hotel_room_no, room.capacity AS room_capacity,
       bt.mahram_person_id, mahram.first_name AS mahram_first_name, mahram.last_name AS mahram_last_name
     ${TRAVELLER_FROM}
     LEFT JOIN departure_tier tier ON tier.id = coalesce(bt.tier_id, b.tier_id)
     LEFT JOIN person mahram ON mahram.id = bt.mahram_person_id
     LEFT JOIN LATERAL (${newestDocumentSql('bt.person_id', `'passport'`)}) pass ON true
     LEFT JOIN LATERAL (
       SELECT vc.visa_no, vc.kind FROM visa_case vc
       WHERE vc.booking_traveller_id = bt.id AND vc.status = 'approved'
       ORDER BY (vc.departure_id IS NOT DISTINCT FROM b.departure_id) DESC, vc.issued_on DESC NULLS LAST, vc.id
       LIMIT 1
     ) visa ON true
     LEFT JOIN LATERAL (
       SELECT st.id, st.city, h.name AS hotel_name
       FROM departure_stay st LEFT JOIN hotel h ON h.id = st.hotel_id
       WHERE st.departure_id = b.departure_id
         AND ($2::uuid IS NULL OR st.id = $2)
         AND (st.tier_id IS NULL OR st.tier_id = coalesce(bt.tier_id, b.tier_id))
       ORDER BY st.seq, st.check_in, st.id
       LIMIT 1
     ) stay ON true
     LEFT JOIN LATERAL (
       SELECT r.label, r.hotel_room_no, r.capacity
       FROM rooming_plan rp
       JOIN room_assignment ra ON ra.plan_id = rp.id AND ra.booking_traveller_id = bt.id
       JOIN room r ON r.id = ra.room_id
       WHERE rp.stay_id = stay.id AND rp.status IN ${PUBLISHED_PLAN_SQL}
         AND rp.version = (SELECT max(v.version) FROM rooming_plan v WHERE v.stay_id = stay.id AND v.status IN ${PUBLISHED_PLAN_SQL})
       LIMIT 1
     ) room ON true
     WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL} AND ($2::uuid IS NULL OR stay.id IS NOT NULL)
     ORDER BY p.last_name, p.first_name, bt.id`;

/** Names as an airline prints them: capital Latin letters and spaces only. */
function airlineText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]+/g, ' ')
    .trim();
}

type AirlineTitle = 'MR' | 'MRS' | 'CHD' | 'INF';

// Airlines count ages on the day of travel: an infant is under 2, a child under 12.
function airlineTitle(t: Row, departsOn: string): AirlineTitle | null {
  if (t.birth_date) {
    const age = ageOn(t.birth_date, departsOn);
    if (age < 2) return 'INF';
    if (age < 12) return 'CHD';
  } else if (t.pax_type === 'infant') return 'INF';
  else if (t.pax_type !== 'adult') return 'CHD';
  if (t.sex === 'M' || (!t.sex && t.civility === 'M')) return 'MR';
  if (t.sex === 'F' || (!t.sex && (t.civility === 'MME' || t.civility === 'MLLE'))) return 'MRS';
  // Nothing on file says it: the line is left without a title for a person to complete, never guessed from the name.
  return null;
}

export function registerManifestRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/manifest', permission: 'visa.read', params: zIdParams, query: manifestQuery,
    handler: async (ctx, { params, query }) => {
      const departure = await loadDeparture(ctx, params.id);
      const stays = await ctx.db.query(
        `SELECT st.id, st.seq, st.city, st.tier_id, st.check_in, st.check_out, st.hotel_id, h.name AS hotel_name
         FROM departure_stay st LEFT JOIN hotel h ON h.id = st.hotel_id
         WHERE st.departure_id = $1 ORDER BY st.seq, st.check_in, st.id`,
        [departure.id],
      );
      const stay = query.stay_id ? (stays.find((s) => s.id === query.stay_id) ?? null) : null;
      if (query.stay_id && !stay) throw notFound('Stay');
      const plan = stay
        ? await ctx.db.maybeOne(`SELECT id, version, status, published_at, sent_at FROM rooming_plan WHERE stay_id = $1 AND status IN ${PUBLISHED_PLAN_SQL} ORDER BY version DESC LIMIT 1`, [stay.id])
        : null;
      const rows = await ctx.db.query(MANIFEST_SQL, [departure.id, stay?.id ?? null]);
      const items = rows.map((r, i) => ({
        no: i + 1,
        traveller_id: r.traveller_id,
        booking_id: r.booking_id,
        booking_ref: r.booking_ref,
        person_id: r.person_id,
        pax_type: r.pax_type,
        is_lead: r.is_lead,
        first_name: r.first_name,
        last_name: r.last_name,
        first_name_ar: r.first_name_ar,
        last_name_ar: r.last_name_ar,
        sex: r.sex,
        birth_date: r.birth_date,
        nationality: r.nationality,
        passport_no: r.passport_no,
        passport_expires_on: r.passport_expires_on,
        visa_no: r.visa_no,
        phone: r.phone,
        tier_id: r.tier_id,
        tier_code: r.tier_code,
        tier_name: r.tier_name,
        stay_id: r.stay_id,
        stay_city: r.stay_city,
        hotel_name: r.hotel_name,
        room_label: r.room_label,
        hotel_room_no: r.hotel_room_no,
        mahram_person_id: r.mahram_person_id,
        mahram_name: r.mahram_person_id ? displayName({ first_name: r.mahram_first_name, last_name: r.mahram_last_name }) : null,
      }));

      if (query.format === 'csv') {
        return csvResponse(
          fileName('manifeste', departure.code, stay?.city),
          ['N°', 'Nom', 'Prénom', 'Nom (arabe)', 'Prénom (arabe)', 'Sexe', 'Date de naissance', 'Nationalité', 'N° passeport', 'Expiration passeport', 'N° visa', 'Téléphone', 'Dossier', 'Formule', 'Chambre', 'N° chambre hôtel', 'Mahram'],
          items.map((i) => [i.no, i.last_name, i.first_name, i.last_name_ar, i.first_name_ar, i.sex, i.birth_date, i.nationality, i.passport_no, i.passport_expires_on, i.visa_no, i.phone, i.booking_ref, i.tier_name, i.room_label, i.hotel_room_no, i.mahram_name]),
        );
      }
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, kind: departure.kind, status: departure.status, departs_on: departure.departs_on, returns_on: departure.returns_on },
        stay,
        // The published rooming plan the rooms are read from; null when the stay has none (or no stay was asked for).
        rooming_plan: plan,
        stays,
        items,
        total: items.length,
        totals: {
          men: items.filter((i) => i.sex === 'M').length,
          women: items.filter((i) => i.sex === 'F').length,
          adults: items.filter((i) => i.pax_type === 'adult').length,
          children: items.filter((i) => i.pax_type === 'child_with_bed' || i.pax_type === 'child_no_bed').length,
          infants: items.filter((i) => i.pax_type === 'infant').length,
          without_passport: items.filter((i) => !i.passport_no).length,
          without_visa: items.filter((i) => !i.visa_no).length,
          without_room: items.filter((i) => !i.room_label).length,
        },
      };
    },
  });

  route(app, {
    method: 'GET', url: '/departures/:id/manifest/airline', permission: 'visa.read', params: zIdParams, query: airlineQuery,
    handler: async (ctx, { params, query }) => {
      const departure = await loadDeparture(ctx, params.id);
      const rows = await ctx.db.query(MANIFEST_SQL, [departure.id, null]);
      const items = rows
        .map((r) => {
          // The names printed on the passport win over the names typed on the person's file: the airline compares with the passport.
          const fromPassport = Boolean(r.surname_latin && r.given_names_latin);
          const lastName = airlineText(fromPassport ? r.surname_latin : r.last_name);
          const firstName = airlineText(fromPassport ? r.given_names_latin : r.first_name);
          const title = airlineTitle(r, departure.departs_on);
          return {
            traveller_id: r.traveller_id as string,
            person_id: r.person_id as string,
            booking_ref: r.booking_ref as string,
            name: `${lastName}/${firstName}${title ? ` ${title}` : ''}`,
            last_name: lastName,
            first_name: firstName,
            title,
            birth_date: r.birth_date as string | null,
            passport_no: r.passport_no as string | null,
            passport_expires_on: r.passport_expires_on as string | null,
            nationality: r.nationality as string,
            // What the airline will send the list back for.
            missing: [...(title ? [] : ['title']), ...(r.birth_date ? [] : ['birth_date']), ...(r.passport_no ? [] : ['passport_no']), ...(r.passport_expires_on ? [] : ['passport_expires_on'])],
          };
        })
        .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
        .map((item, i) => ({ no: i + 1, ...item }));

      if (query.format === 'csv') {
        return csvResponse(
          fileName('liste-compagnie', departure.code),
          ['NO', 'NAME', 'DATE OF BIRTH', 'PASSPORT NO', 'PASSPORT EXPIRY', 'NATIONALITY'],
          items.map((i) => [i.no, i.name, i.birth_date, i.passport_no, i.passport_expires_on, i.nationality]),
        );
      }
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, departs_on: departure.departs_on, returns_on: departure.returns_on },
        items,
        total: items.length,
        incomplete: items.filter((i) => i.missing.length > 0).length,
      };
    },
  });
}
