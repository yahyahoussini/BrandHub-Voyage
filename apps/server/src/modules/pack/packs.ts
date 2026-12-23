// The pilgrim's pack of a departure: one overview to prepare it, then a numbered pack issued from a frozen copy of
// everything its badges, luggage tags and day-by-day booklet print. A later change to the departure does not change a
// pack already issued; the agency issues a new one.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, RawResponse, route, zId, zIdParams } from '../../core/http';
import { newToken } from '../../core/security';
import { readStoredFile } from '../../domain/file-store';
import { nextRef } from '../../domain/sequence';
import { editableDeparture, guideOf, listDays, listGroups, listPackFlights, listPackStaff, listPackStays, listPackTravellers, loadDeparture, packWarnings, staysOf } from './shared';

/** Where the QR code of a badge leads, on the agency's own site: the screen puts its address in front. */
export function contactPath(key: string): string {
  return `/contact/${key}`;
}

const AGENCY_COLUMNS = `trade_name, legal_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, address, city, phone, email, website, logo_attachment_id`;

const PACK_LIST_SQL = `SELECT pk.id, pk.number, pk.issued_at, pk.traveller_count, pk.departure_id, u.full_name AS issued_by_name
     FROM pack_document pk LEFT JOIN app_user u ON u.id = pk.issued_by`;

function listPacks(db: Db, departureId: string): Promise<Row[]> {
  return db.query(`${PACK_LIST_SQL} WHERE pk.departure_id = $1 ORDER BY pk.issued_at DESC, pk.number DESC`, [departureId]);
}

/** A pack, reached only through a departure this user may open. */
async function loadPack(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const pack = await ctx.db.maybeOne(
    `SELECT pk.*, u.full_name AS issued_by_name FROM pack_document pk
     JOIN departure d ON d.id = pk.departure_id
     LEFT JOIN app_user u ON u.id = pk.issued_by
     WHERE pk.id = $1${branchClause(ctx, 'd.branch_id', params)}`,
    params,
  );
  if (!pack) throw notFound('Pack');
  return pack;
}

/** Everything a pack is built from, read now. */
async function gather(db: Db, departureId: string) {
  // One after the other: they share the transaction's one connection, which answers one query at a time.
  const travellers = await listPackTravellers(db, departureId);
  const groups = await listGroups(db, departureId);
  const days = await listDays(db, departureId);
  const staff = await listPackStaff(db, departureId);
  const stays = await listPackStays(db, departureId);
  const flights = await listPackFlights(db, departureId);
  return { travellers, groups, days, staff, stays, flights };
}

export function registerPackRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/pack', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const parts = await gather(ctx.db, departure.id);
      const agencyPhone = await ctx.db.scalar<string | null>('SELECT phone FROM agency WHERE id = $1', [ctx.agencyId]);
      const pack = ctx.settings.pilgrim_pack;
      return {
        departure: { id: departure.id, code: departure.code, status: departure.status, departs_on: departure.departs_on, returns_on: departure.returns_on, nights: departure.nights },
        travellers: parts.travellers.map((t) => ({
          id: t.id,
          person_id: t.person_id,
          booking_id: t.booking_id,
          booking_ref: t.booking_ref,
          first_name: t.first_name,
          last_name: t.last_name,
          first_name_ar: t.first_name_ar,
          last_name_ar: t.last_name_ar,
          tier_name: t.tier_name,
          group_id: t.group_id,
          has_photo: Boolean(t.photo_attachment_id),
        })),
        groups: parts.groups,
        days: parts.days,
        staff: parts.staff,
        packs: await listPacks(ctx.db, departure.id),
        contact_path: departure.contact_key ? contactPath(departure.contact_key) : null,
        warnings: packWarnings({ ...parts, agencyPhone, emergencyPhone: pack.emergency_phone, nights: Number(departure.nights) }),
      };
    },
  });

  route(app, {
    method: 'GET', url: '/departures/:id/packs', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const items = await listPacks(ctx.db, departure.id);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/packs', permission: 'departures.write', params: zIdParams, body: z.strictObject({}).optional(),
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const parts = await gather(ctx.db, departure.id);
      if (parts.travellers.length === 0) throw ruleViolation('no_travellers', 'Nobody travels on this departure yet: there is no pack to print.');

      // The key behind the badges' QR code is made once and kept: badges printed earlier keep working.
      let key: string = departure.contact_key;
      if (!key) {
        key = newToken(16);
        await ctx.db.exec('UPDATE departure SET contact_key = $1 WHERE id = $2', [key, departure.id]);
      }
      const agency = await ctx.db.one(`SELECT ${AGENCY_COLUMNS} FROM agency WHERE id = $1`, [ctx.agencyId], 'Agency');
      const issuedBy = await ctx.db.scalar<string>('SELECT full_name FROM app_user WHERE id = $1', [ctx.userId]);
      const settings = ctx.settings.pilgrim_pack;
      const number = await nextRef(ctx.db, 'pack', 'PK');
      const issuedAt = ctx.now;

      const snapshot = {
        number,
        issued_at: issuedAt.toISOString(),
        issued_by_name: issuedBy ?? null,
        contact_path: contactPath(key),
        agency,
        settings,
        departure: {
          id: departure.id,
          code: departure.code,
          kind: departure.kind,
          title: departure.title,
          title_ar: departure.title_ar,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          nights: Number(departure.nights),
          meeting_point: departure.meeting_point,
        },
        staff: parts.staff,
        groups: parts.groups.map((g) => ({ id: g.id, name: g.name, name_ar: g.name_ar, guide_staff_id: g.guide_staff_id, traveller_count: g.traveller_count })),
        stays: parts.stays,
        flights: parts.flights,
        days: parts.days.map((d) => ({ day_no: d.day_no, date: d.date, city: d.city, title: d.title, title_ar: d.title_ar, body: d.body, body_ar: d.body_ar })),
        travellers: parts.travellers.map((t) => {
          const guide = guideOf(parts.staff, parts.groups, t.group_id);
          return {
            id: t.id,
            first_name: t.first_name,
            last_name: t.last_name,
            first_name_ar: t.first_name_ar,
            last_name_ar: t.last_name_ar,
            booking_ref: t.booking_ref,
            tier_name: t.tier_name,
            group_id: t.group_id,
            group_name: t.group_name,
            group_name_ar: t.group_name_ar,
            photo_attachment_id: settings.badge_shows.photo ? t.photo_attachment_id : null,
            stay_ids: staysOf(parts.stays, t.tier_id).map((s) => s.id),
            guide: guide ? { name: guide.name, role: guide.role, phone: guide.phone } : null,
          };
        }),
      };

      const row = await ctx.db.insert('pack_document', {
        departure_id: departure.id,
        number,
        issued_at: issuedAt,
        issued_by: ctx.userId,
        traveller_count: parts.travellers.length,
        snapshot: JSON.stringify(snapshot),
      });
      await ctx.audit('pack.issued', 'pack_document', row.id, `${departure.code} : pack du pèlerin ${number} (${parts.travellers.length} voyageur(s))`, {
        departure_id: departure.id,
        number,
        traveller_count: parts.travellers.length,
      });
      return { id: row.id, number, issued_at: row.issued_at, traveller_count: parts.travellers.length, issued_by_name: issuedBy ?? null, departure_id: departure.id, snapshot };
    },
  });

  route(app, {
    method: 'GET', url: '/packs/:id', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const pack = await loadPack(ctx, params.id);
      return { id: pack.id, number: pack.number, issued_at: pack.issued_at, traveller_count: pack.traveller_count, issued_by_name: pack.issued_by_name, departure_id: pack.departure_id, snapshot: pack.snapshot };
    },
  });

  // The photos printed on the badges. Only a photo the pack itself carries is sent: the pack is not a door to the customer file.
  route(app, {
    method: 'GET', url: '/packs/:id/photos/:attachmentId', permission: 'departures.read', params: z.object({ id: zId, attachmentId: zId }),
    handler: async (ctx, { params }) => {
      const pack = await loadPack(ctx, params.id);
      const travellers: Row[] = Array.isArray(pack.snapshot?.travellers) ? pack.snapshot.travellers : [];
      if (!travellers.some((t) => t.photo_attachment_id === params.attachmentId)) throw notFound('Photo');
      const file = await ctx.db.maybeOne(`SELECT id, agency_id, mime_type FROM attachment WHERE id = $1 AND entity_type = 'person_document'`, [params.attachmentId]);
      if (!file || !String(file.mime_type).startsWith('image/')) throw notFound('Photo');
      const bytes = await readStoredFile(file.agency_id, file.id);
      if (!bytes) throw notFound('Photo');
      return new RawResponse(file.mime_type, bytes);
    },
  });
}
