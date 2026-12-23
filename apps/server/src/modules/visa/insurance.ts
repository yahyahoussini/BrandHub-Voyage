// The travel insurance of a traveller: who insures, the policy, the days covered, the cover for medical care abroad,
// and the scanned certificate. One per traveller of a file. What deserves attention is said, never enforced:
// cover that starts after the departure or ends before the return, a Schengen trip below the 30 000 EUR the
// Schengen states ask, a certificate not scanned yet.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, RawResponse, route, zCurrency, zDate, zIdParams, zMoney } from '../../core/http';
import { readStoredFile } from '../../domain/file-store';
import { displayName, LIVE_TRAVELLER_SQL, loadDeparture, loadTraveller, TRAVELLER_FROM } from './shared';
import { dropFile, fileOut, MAX_FILE_BYTES, storeFile, uploadedFile } from './stored';

/** What the Schengen states ask a travel insurance to pay at least, in euro cents. */
export const SCHENGEN_MIN_COVER_EUR_MINOR = 3_000_000;

export type InsuranceWarning = 'starts_after_departure' | 'ends_before_return' | 'below_schengen_minimum' | 'schengen_cover_unknown' | 'no_certificate';

const zText = (max: number) => z.string().trim().min(1).max(max);
const insuranceBody = z.strictObject({
  insurer: zText(120),
  policy_no: zText(80),
  starts_on: zDate,
  ends_on: zDate,
  cover_minor: zMoney.nullish(),
  cover_currency: zCurrency.nullish(),
  notes: z.string().trim().max(2000).nullish().transform((v) => (v === '' ? null : v)),
});
const uploadQuery = z.object({ file_name: z.string().trim().min(1).max(200).optional() });

// $1 = the condition's first parameter, as given by the caller.
const INSURANCE_SELECT = `SELECT bt.id AS traveller_id, bt.booking_id, b.ref AS booking_ref, bt.person_id, bt.status AS traveller_status, b.status AS booking_status, b.branch_id,
       p.first_name, p.last_name, p.first_name_ar, p.last_name_ar,
       coalesce(d.departs_on, b.travel_start) AS travel_start, coalesce(d.returns_on, b.travel_end) AS travel_end,
       EXISTS (SELECT 1 FROM visa_case vc WHERE vc.booking_traveller_id = bt.id AND vc.kind = 'schengen' AND vc.status NOT IN ('cancelled','rejected')) AS schengen,
       ti.id AS insurance_id, ti.insurer, ti.policy_no, ti.starts_on, ti.ends_on, ti.cover_minor, ti.cover_currency, ti.notes,
       ti.certificate_attachment_id, ti.created_at AS insurance_created_at, ti.updated_at AS insurance_updated_at,
       cert.id AS cert_id, cert.file_name AS cert_name, cert.mime_type AS cert_mime, cert.size_bytes AS cert_size, cert.created_at AS cert_at
     ${TRAVELLER_FROM}
     LEFT JOIN travel_insurance ti ON ti.booking_traveller_id = bt.id
     LEFT JOIN attachment cert ON cert.id = ti.certificate_attachment_id`;

export function insuranceWarnings(r: Row): InsuranceWarning[] {
  if (!r.insurance_id) return [];
  const warnings: InsuranceWarning[] = [];
  if (r.travel_start && r.starts_on > r.travel_start) warnings.push('starts_after_departure');
  if (r.travel_end && r.ends_on < r.travel_end) warnings.push('ends_before_return');
  if (r.schengen) {
    if (r.cover_minor === null) warnings.push('schengen_cover_unknown');
    else if (r.cover_currency === 'EUR' && Number(r.cover_minor) < SCHENGEN_MIN_COVER_EUR_MINOR) warnings.push('below_schengen_minimum');
  }
  if (!r.certificate_attachment_id) warnings.push('no_certificate');
  return warnings;
}

function insuranceOut(r: Row) {
  if (!r.insurance_id) return null;
  return {
    id: r.insurance_id as string,
    insurer: r.insurer as string,
    policy_no: r.policy_no as string,
    starts_on: r.starts_on as string,
    ends_on: r.ends_on as string,
    cover_minor: r.cover_minor === null ? null : Number(r.cover_minor),
    cover_currency: r.cover_currency as string | null,
    notes: r.notes as string | null,
    certificate: fileOut(r, 'cert_'),
    created_at: r.insurance_created_at as Date,
    updated_at: r.insurance_updated_at as Date,
  };
}

function lineOut(r: Row) {
  return {
    traveller_id: r.traveller_id as string,
    booking_id: r.booking_id as string,
    booking_ref: r.booking_ref as string,
    person_id: r.person_id as string,
    first_name: r.first_name as string,
    last_name: r.last_name as string,
    first_name_ar: r.first_name_ar as string | null,
    last_name_ar: r.last_name_ar as string | null,
    travel_start: r.travel_start as string | null,
    travel_end: r.travel_end as string | null,
    schengen: r.schengen as boolean,
    insurance: insuranceOut(r),
    warnings: insuranceWarnings(r),
  };
}

async function loadLine(ctx: Ctx, travellerId: string): Promise<Row> {
  await loadTraveller(ctx, travellerId);
  return ctx.db.one(`${INSURANCE_SELECT} WHERE bt.id = $1`, [travellerId], 'Traveller');
}

export function registerInsuranceRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/travellers/:id/insurance', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => lineOut(await loadLine(ctx, params.id)),
  });

  route(app, {
    method: 'PUT', url: '/travellers/:id/insurance', permission: 'visa.write', params: zIdParams, body: insuranceBody,
    handler: async (ctx, { params, body }) => {
      const traveller = await loadTraveller(ctx, params.id);
      if (!traveller.is_live) throw ruleViolation('not_travelling', `${displayName(traveller)} no longer travels.`);
      if (body.ends_on < body.starts_on) throw ruleViolation('dates_reversed', 'The cover ends before it starts.', { starts_on: body.starts_on, ends_on: body.ends_on });
      const coverGiven = body.cover_minor !== null && body.cover_minor !== undefined;
      const currencyGiven = body.cover_currency !== null && body.cover_currency !== undefined;
      if (coverGiven !== currencyGiven) throw ruleViolation('cover_incomplete', 'Give the amount of cover with its currency, or neither.');
      const values = {
        insurer: body.insurer,
        policy_no: body.policy_no,
        starts_on: body.starts_on,
        ends_on: body.ends_on,
        cover_minor: coverGiven ? body.cover_minor : null,
        cover_currency: currencyGiven ? body.cover_currency : null,
        notes: body.notes ?? null,
      };
      const before = await ctx.db.maybeOne('SELECT * FROM travel_insurance WHERE booking_traveller_id = $1 FOR UPDATE', [traveller.id]);
      const label = `Assurance de ${displayName(traveller)} (${traveller.booking_ref})`;
      if (!before) {
        const row = await ctx.db.insert('travel_insurance', { booking_traveller_id: traveller.id, ...values, created_by: ctx.userId, updated_by: ctx.userId });
        await ctx.audit('travel_insurance.saved', 'travel_insurance', row.id, `${label} : ${body.insurer} n° ${body.policy_no}`, { booking_traveller_id: traveller.id, created: true, ...values });
      } else {
        const changed = (Object.keys(values) as (keyof typeof values)[]).filter((k) => String(before[k] ?? '') !== String(values[k] ?? ''));
        if (changed.length > 0) {
          await ctx.db.update('travel_insurance', before.id, { ...values, updated_by: ctx.userId }, 'Insurance');
          await ctx.audit('travel_insurance.saved', 'travel_insurance', before.id, `${label} : modifiée`, {
            booking_traveller_id: traveller.id,
            created: false,
            changed: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: values[k] }])),
          });
        }
      }
      return lineOut(await loadLine(ctx, traveller.id));
    },
  });

  route(app, {
    method: 'DELETE', url: '/travellers/:id/insurance', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const traveller = await loadTraveller(ctx, params.id);
      const row = await ctx.db.maybeOne('DELETE FROM travel_insurance WHERE booking_traveller_id = $1 RETURNING *', [traveller.id]);
      if (!row) throw notFound('Insurance');
      const gone = row.certificate_attachment_id ? await dropFile(ctx, row.certificate_attachment_id) : null;
      await ctx.audit('travel_insurance.removed', 'travel_insurance', row.id, `Assurance de ${displayName(traveller)} (${traveller.booking_ref}) retirée`, {
        booking_traveller_id: traveller.id,
        insurer: row.insurer,
        policy_no: row.policy_no,
        certificate_sha256: gone?.sha256 ?? null,
      });
      return lineOut(await loadLine(ctx, traveller.id));
    },
  });

  route(app, {
    method: 'POST', url: '/travellers/:id/insurance/certificate', permission: 'visa.write', params: zIdParams, query: uploadQuery, bodyLimit: MAX_FILE_BYTES,
    handler: async (ctx, { params, query }, { req }) => {
      const { bytes, type } = uploadedFile(req.body);
      const traveller = await loadTraveller(ctx, params.id);
      const insurance = await ctx.db.maybeOne('SELECT * FROM travel_insurance WHERE booking_traveller_id = $1 FOR UPDATE', [traveller.id]);
      if (!insurance) throw ruleViolation('insurance_missing', 'Record the insurance (insurer, policy, dates) before its certificate.');
      const row = await storeFile(ctx, 'travel_insurance', insurance.id, 'insurance_certificate', query.file_name, bytes, type);
      await ctx.db.update('travel_insurance', insurance.id, { certificate_attachment_id: row.id, updated_by: ctx.userId }, 'Insurance');
      const replaced = insurance.certificate_attachment_id ? await dropFile(ctx, insurance.certificate_attachment_id) : null;
      await ctx.audit('travel_insurance.certificate_attached', 'travel_insurance', insurance.id, `Attestation d'assurance de ${displayName(traveller)} (${traveller.booking_ref}) : ${row.file_name}`, {
        booking_traveller_id: traveller.id,
        file_name: row.file_name,
        sha256: row.sha256,
        replaced: replaced ? { file_name: replaced.file_name, sha256: replaced.sha256 } : null,
      });
      return lineOut(await loadLine(ctx, traveller.id));
    },
  });

  route(app, {
    method: 'GET', url: '/travellers/:id/insurance/certificate', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const line = await loadLine(ctx, params.id);
      if (!line.cert_id) throw notFound('Certificate');
      const bytes = await readStoredFile(ctx.agencyId, line.cert_id);
      if (!bytes) throw notFound('File');
      return new RawResponse(line.cert_mime, bytes, line.cert_name);
    },
  });

  route(app, {
    method: 'DELETE', url: '/travellers/:id/insurance/certificate', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const traveller = await loadTraveller(ctx, params.id);
      const insurance = await ctx.db.maybeOne('SELECT * FROM travel_insurance WHERE booking_traveller_id = $1 FOR UPDATE', [traveller.id]);
      if (!insurance?.certificate_attachment_id) throw notFound('Certificate');
      await ctx.db.update('travel_insurance', insurance.id, { certificate_attachment_id: null, updated_by: ctx.userId }, 'Insurance');
      const gone = await dropFile(ctx, insurance.certificate_attachment_id);
      await ctx.audit('travel_insurance.certificate_removed', 'travel_insurance', insurance.id, `Attestation d'assurance de ${displayName(traveller)} (${traveller.booking_ref}) retirée`, {
        booking_traveller_id: traveller.id,
        file_name: gone?.file_name ?? null,
        sha256: gone?.sha256 ?? null,
      });
      return lineOut(await loadLine(ctx, traveller.id));
    },
  });

  route(app, {
    method: 'GET', url: '/departures/:id/insurances', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const rows = await ctx.db.query(`${INSURANCE_SELECT} WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL} ORDER BY p.last_name, p.first_name, bt.id`, [departure.id]);
      const items = rows.map(lineOut);
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, kind: departure.kind, status: departure.status, departs_on: departure.departs_on, returns_on: departure.returns_on },
        items,
        totals: {
          travellers: items.length,
          insured: items.filter((i) => i.insurance).length,
          without: items.filter((i) => !i.insurance).length,
          with_warnings: items.filter((i) => i.warnings.length > 0).length,
        },
      };
    },
  });
}
