// The Nusuk-ready file of a departure to Saudi Arabia: one line per traveller who really travels, with what the
// Saudi company asks to type (or import) into Nusuk for the group's visas. Names come as the passport's machine
// zone writes them when it was read; otherwise as kept on the person, in capitals.
// The file is only prepared here: sending it to the Saudi company or to Nusuk is the agency's own act.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zIdParams } from '../../core/http';
import { csvResponse } from './csv';
import { displayName, LIVE_TRAVELLER_SQL, loadDeparture, newestDocumentSql, TRAVELLER_FROM, zExportFormat } from './shared';
import { safeName } from './stored';

const query = z.object({ format: zExportFormat });

// $1 = departure.
const NUSUK_SQL = `SELECT bt.id AS traveller_id, b.ref AS booking_ref, bt.pax_type,
       p.sex, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.birth_date, p.birth_place, p.nationality, p.phone,
       g.name AS group_name, g.sort_order AS group_order,
       pass.number AS passport_no, pass.issuing_country, pass.issued_on AS passport_issued_on, pass.expires_on AS passport_expires_on,
       pass.surname_latin, pass.given_names_latin,
       vac.issued_on AS meningitis_on,
       mahram.first_name AS mahram_first_name, mahram.last_name AS mahram_last_name,
       visa.status AS visa_status, visa.application_ref
     ${TRAVELLER_FROM}
     LEFT JOIN departure_group g ON g.id = bt.departure_group_id
     LEFT JOIN person mahram ON mahram.id = bt.mahram_person_id
     LEFT JOIN LATERAL (${newestDocumentSql('bt.person_id', `'passport'`)}) pass ON true
     LEFT JOIN LATERAL (${newestDocumentSql('bt.person_id', `'vaccination'`)}) vac ON true
     LEFT JOIN LATERAL (
       SELECT vc.status, vc.application_ref FROM visa_case vc
       WHERE vc.booking_traveller_id = bt.id AND vc.kind = 'umrah' AND vc.status <> 'cancelled'
       ORDER BY (vc.departure_id IS NOT DISTINCT FROM b.departure_id) DESC, vc.updated_at DESC, vc.id
       LIMIT 1
     ) visa ON true
     WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
     ORDER BY g.sort_order NULLS LAST, lower(g.name) NULLS LAST, upper(coalesce(pass.surname_latin, p.last_name)), upper(coalesce(pass.given_names_latin, p.first_name)), bt.id`;

/** Latin capitals without accents, as a passport's machine zone writes a name. */
function latin(value: string | null | undefined): string {
  return (value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

export function nusukLine(r: Row, n: number) {
  const surname = r.surname_latin ? latin(r.surname_latin) : latin(r.last_name);
  const given = r.given_names_latin ? latin(r.given_names_latin) : latin(r.first_name);
  return {
    n,
    traveller_id: r.traveller_id as string,
    group: r.group_name as string | null,
    surname,
    given_names: given,
    names_from_passport: Boolean(r.surname_latin || r.given_names_latin),
    last_name_ar: r.last_name_ar as string | null,
    first_name_ar: r.first_name_ar as string | null,
    sex: r.sex as string | null,
    birth_date: r.birth_date as string | null,
    birth_place: r.birth_place as string | null,
    nationality: r.nationality as string,
    passport_no: r.passport_no as string | null,
    passport_country: r.issuing_country as string | null,
    passport_issued_on: r.passport_issued_on as string | null,
    passport_expires_on: r.passport_expires_on as string | null,
    phone: r.phone as string | null,
    mahram: r.mahram_last_name ? displayName({ first_name: r.mahram_first_name, last_name: r.mahram_last_name }) : null,
    meningitis_on: r.meningitis_on as string | null,
    booking_ref: r.booking_ref as string,
    visa_status: r.visa_status as string | null,
    application_ref: r.application_ref as string | null,
    missing: [
      ...(r.passport_no ? [] : ['passport_no']),
      ...(r.passport_expires_on ? [] : ['passport_expires_on']),
      ...(r.birth_date ? [] : ['birth_date']),
      ...(r.sex ? [] : ['sex']),
      ...(r.meningitis_on ? [] : ['meningitis_on']),
    ],
  };
}

const HEADERS = [
  'N°', 'Groupe', 'Nom (passeport)', 'Prénoms (passeport)', 'الاسم العائلي', 'الاسم الشخصي', 'Sexe', 'Date de naissance', 'Lieu de naissance',
  'Nationalité', 'N° passeport', 'Pays de délivrance', 'Délivré le', 'Expire le', 'Téléphone', 'Mahram', 'Vaccin méningite (date)',
  'Dossier', 'Statut visa', 'Réf. demande',
];

export function registerNusukRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/visas/nusuk', permission: 'visa.read', params: zIdParams, query,
    handler: async (ctx, { params, query: q }) => {
      const departure = await loadDeparture(ctx, params.id);
      if (departure.kind !== 'umrah' && departure.destination_country !== 'SA') {
        throw ruleViolation('nusuk_not_saudi', 'The Nusuk file is prepared for Umrah departures and trips to Saudi Arabia.', { kind: departure.kind, destination_country: departure.destination_country });
      }
      const rows = await ctx.db.query(NUSUK_SQL, [departure.id]);
      const lines = rows.map((r, i) => nusukLine(r, i + 1));
      if (q.format === 'csv') {
        return csvResponse(`${safeName('nusuk', departure.code)}.csv`, HEADERS, lines.map((l) => [
          l.n, l.group, l.surname, l.given_names, l.last_name_ar, l.first_name_ar, l.sex, l.birth_date, l.birth_place,
          l.nationality, l.passport_no, l.passport_country, l.passport_issued_on, l.passport_expires_on, l.phone, l.mahram, l.meningitis_on,
          l.booking_ref, l.visa_status, l.application_ref,
        ]));
      }
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, kind: departure.kind, departs_on: departure.departs_on, returns_on: departure.returns_on },
        items: lines,
        totals: { travellers: lines.length, complete: lines.filter((l) => l.missing.length === 0).length, incomplete: lines.filter((l) => l.missing.length > 0).length },
      };
    },
  });
}
