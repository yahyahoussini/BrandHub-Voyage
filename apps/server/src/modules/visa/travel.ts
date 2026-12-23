// What happened at the border: the day a traveller entered on their visa, the day they left, and who is still
// abroad after the group came back.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ruleViolation } from '../../core/errors';
import { route, zDate, zIdParams } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { applyAlerts, CASE_FROM } from './alerts';
import { caseOut, loadCase, notInFuture } from './cases';
import { addDays, daysBetween, displayName, loadDeparture, newestDocumentSql } from './shared';

const entryBody = z.strictObject({ entered_on: zDate.nullable() });
const exitBody = z.strictObject({ exited_on: zDate.nullable() });

export function registerTravelRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/visa-cases/:id/entry', permission: 'visa.write', params: zIdParams, body: entryBody,
    handler: async (ctx, { params, body }) => {
      const c = await loadCase(ctx, params.id, true);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const enteredOn = body.entered_on;
      if (enteredOn === c.entered_on) return caseOut(c, today);
      if (c.status !== 'approved') throw ruleViolation('not_approved', 'An entry is recorded on an approved visa only.', { status: c.status });
      if (enteredOn === null && c.exited_on) throw ruleViolation('exit_recorded', 'Remove the exit before removing the entry.');
      notInFuture('entered_on', enteredOn, today);
      if (enteredOn && c.exited_on && c.exited_on < enteredOn) throw ruleViolation('exit_before_entry', `The exit is recorded on ${c.exited_on}: the entry cannot be after it.`);

      await ctx.db.update('visa_case', c.id, { entered_on: enteredOn }, 'Visa case');
      await ctx.audit('visa_case.entry_recorded', 'visa_case', c.id, `${displayName(c)} (${c.booking_ref}) : ${enteredOn ? `entrée le ${enteredOn}` : 'entrée retirée'}`, {
        from: c.entered_on,
        to: enteredOn,
        booking_traveller_id: c.booking_traveller_id,
      });
      const fresh = await loadCase(ctx, c.id);
      await applyAlerts(ctx, [fresh], today);
      return caseOut(fresh, today);
    },
  });

  route(app, {
    method: 'POST', url: '/visa-cases/:id/exit', permission: 'visa.write', params: zIdParams, body: exitBody,
    handler: async (ctx, { params, body }) => {
      const c = await loadCase(ctx, params.id, true);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const exitedOn = body.exited_on;
      if (exitedOn === c.exited_on) return caseOut(c, today);
      if (exitedOn !== null) {
        if (!c.entered_on) throw ruleViolation('not_entered', 'Record the entry before the exit.');
        if (exitedOn < c.entered_on) throw ruleViolation('exit_before_entry', `The traveller entered on ${c.entered_on}: the exit cannot be before it.`);
        notInFuture('exited_on', exitedOn, today);
      }

      await ctx.db.update('visa_case', c.id, { exited_on: exitedOn }, 'Visa case');
      await ctx.audit('visa_case.exit_recorded', 'visa_case', c.id, `${displayName(c)} (${c.booking_ref}) : ${exitedOn ? `sortie le ${exitedOn}` : 'sortie retirée'}`, {
        from: c.exited_on,
        to: exitedOn,
        booking_traveller_id: c.booking_traveller_id,
      });
      const fresh = await loadCase(ctx, c.id);
      await applyAlerts(ctx, [fresh], today);
      return caseOut(fresh, today);
    },
  });

  route(app, {
    // Who entered and has not left although the group is back: each of them is an overstay in the making.
    method: 'GET', url: '/departures/:id/visas/still-abroad', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const rows =
        today > departure.returns_on
          ? await ctx.db.query(
              `SELECT vc.id AS visa_case_id, vc.kind, vc.status, vc.visa_no, vc.entered_on, vc.enter_by, vc.max_stay_days, vc.booking_traveller_id,
                      bt.person_id, bt.booking_id, b.ref AS booking_ref,
                      p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.sex, p.phone, p.emergency_name, p.emergency_phone,
                      pass.number AS passport_no
               ${CASE_FROM}
               LEFT JOIN LATERAL (${newestDocumentSql('bt.person_id', `'passport'`)}) pass ON true
               WHERE vc.departure_id = $1 AND vc.entered_on IS NOT NULL AND vc.exited_on IS NULL
               ORDER BY vc.entered_on, p.last_name, p.first_name, vc.id`,
              [departure.id],
            )
          : [];
      const items = rows.map((r) => {
        // The last day the visa lets them stay, when the issuer gave a length of stay.
        const stayUntil: string | null = r.max_stay_days ? addDays(r.entered_on, r.max_stay_days) : null;
        return {
          ...r,
          days_since_return: daysBetween(departure.returns_on, today),
          stay_until: stayUntil,
          overstayed: stayUntil !== null && today > stayUntil,
          days_left: stayUntil === null ? null : daysBetween(today, stayUntil),
        };
      });
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, departs_on: departure.departs_on, returns_on: departure.returns_on, status: departure.status },
        today,
        items,
        total: items.length,
        overstayed: items.filter((i) => i.overstayed).length,
      };
    },
  });
}
