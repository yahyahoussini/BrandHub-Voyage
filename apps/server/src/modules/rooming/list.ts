// The rooming list of one plan, as the hotel receives it: rooms in label order, each with the people who sleep in
// it and what the reception asks for (names in Latin and Arabic letters, sex, passport, nationality, birth date).
// The same data as JSON for the print screen and as CSV.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { RawResponse, route, zIdParams } from '../../core/http';
import { toCsv } from './csv';
import { byLabel, fullName, fullNameAr, loadPlan, loadPlanState } from './store';

const listQuery = z.object({ format: z.enum(['json', 'csv']).default('json') });

const TAG_NAMES: Record<string, string> = { M: 'Hommes', F: 'Femmes', FAMILY: 'Famille', MIXED: 'Mixte' };

function fileName(...parts: Array<string | number | null | undefined>): string {
  return `${parts
    .filter((p) => p !== null && p !== undefined && p !== '')
    .map((p) => String(p).trim().replace(/\s+/g, '-'))
    .join('-')}.csv`;
}

export function registerListRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/rooming-plans/:id/list', permission: 'rooming.read', params: zIdParams, query: listQuery,
    handler: async (ctx, { params, query }) => {
      const state = await loadPlanState(ctx.db, await loadPlan(ctx, params.id));
      const { plan, stay, departure } = state;
      const personIds = [...new Set(state.assignments.flatMap((a) => state.travellers.get(a.booking_traveller_id)?.person_id ?? []))];
      // One passport per person: the one marked as primary, otherwise the one that expires last.
      const passports = new Map<string, Row>();
      if (personIds.length > 0) {
        const rows = await ctx.db.query(
          `SELECT DISTINCT ON (person_id) person_id, number, expires_on, issuing_country
           FROM person_document WHERE kind = 'passport' AND person_id = ANY($1::uuid[])
           ORDER BY person_id, is_primary DESC, expires_on DESC NULLS LAST, id`,
          [personIds],
        );
        for (const row of rows) passports.set(row.person_id, row);
      }

      const rooms = [...state.rooms]
        .sort(byLabel)
        .map((room) => ({
          room_id: room.id as string,
          label: room.label as string,
          hotel_room_no: room.hotel_room_no as string | null,
          floor: room.floor as string | null,
          capacity: room.capacity as number,
          gender_tag: (room.gender_tag as string | null) ?? null,
          notes: room.notes as string | null,
          occupants: state.assignments
            .filter((a) => a.room_id === room.id)
            .flatMap((a) => {
              const t = state.travellers.get(a.booking_traveller_id);
              if (!t) return [];
              const passport = passports.get(t.person_id);
              return [
                {
                  traveller_id: t.traveller_id,
                  person_id: t.person_id,
                  booking_ref: t.booking_ref,
                  name: fullName(t),
                  name_ar: fullNameAr(t),
                  first_name: t.first_name,
                  last_name: t.last_name,
                  first_name_ar: t.first_name_ar,
                  last_name_ar: t.last_name_ar,
                  sex: t.sex,
                  birth_date: t.birth_date,
                  nationality: t.nationality,
                  passport_number: (passport?.number as string | null | undefined) ?? null,
                  passport_expires_on: (passport?.expires_on as string | null | undefined) ?? null,
                  pax_type: t.pax_type,
                  uses_bed: a.uses_bed as boolean,
                  is_lead: t.is_lead,
                },
              ];
            })
            .sort((x, y) => Number(y.uses_bed) - Number(x.uses_bed) || x.last_name.localeCompare(y.last_name) || x.first_name.localeCompare(y.first_name) || (x.traveller_id < y.traveller_id ? -1 : 1)),
        }))
        // A room nobody sleeps in is not on the list the hotel receives.
        .filter((room) => room.occupants.length > 0);

      if (query.format === 'csv') {
        const headers = ['Chambre', 'N° chambre hôtel', 'Étage', 'Lits', 'Type', 'Nom', 'Prénom', 'Nom (arabe)', 'Prénom (arabe)', 'Sexe', 'Date de naissance', 'Nationalité', 'N° passeport', 'Lit', 'Dossier', 'Pension', 'Arrivée', 'Départ', 'Hôtel'];
        const lines = rooms.flatMap((room) =>
          room.occupants.map((o) => [
            room.label,
            room.hotel_room_no,
            room.floor,
            room.capacity,
            room.gender_tag ? (TAG_NAMES[room.gender_tag] ?? room.gender_tag) : null,
            o.last_name,
            o.first_name,
            o.last_name_ar,
            o.first_name_ar,
            o.sex,
            o.birth_date,
            o.nationality,
            o.passport_number,
            o.uses_bed ? 'oui' : 'non',
            o.booking_ref,
            stay.meal_plan as string | null,
            stay.check_in as string,
            stay.check_out as string,
            stay.hotel_name as string | null,
          ]),
        );
        return new RawResponse('text/csv; charset=utf-8', toCsv(headers, lines), fileName('rooming', departure.code, stay.city, `v${plan.version}`));
      }

      const sizes = [...new Set(rooms.map((r) => r.capacity))].sort((x, y) => x - y);
      return {
        plan: { id: plan.id, version: plan.version, status: plan.status, published_at: plan.published_at, sent_at: plan.sent_at, notes: plan.notes },
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, departs_on: departure.departs_on, returns_on: departure.returns_on },
        stay: { id: stay.id, seq: stay.seq, city: stay.city, hotel_id: stay.hotel_id, hotel_name: stay.hotel_name, check_in: stay.check_in, check_out: stay.check_out, nights: stay.nights, meal_plan: stay.meal_plan },
        rooms,
        totals: {
          rooms: rooms.length,
          travellers: rooms.reduce((sum, r) => sum + r.occupants.length, 0),
          beds_used: rooms.reduce((sum, r) => sum + r.occupants.filter((o) => o.uses_bed).length, 0),
          men: rooms.reduce((sum, r) => sum + r.occupants.filter((o) => o.sex === 'M').length, 0),
          women: rooms.reduce((sum, r) => sum + r.occupants.filter((o) => o.sex === 'F').length, 0),
          by_size: sizes.map((capacity) => ({ capacity, rooms: rooms.filter((r) => r.capacity === capacity).length })),
        },
      };
    },
  });
}
