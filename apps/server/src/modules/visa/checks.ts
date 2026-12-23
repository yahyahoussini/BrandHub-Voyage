// The checklist of one traveller, the status of each document, and the board of a departure:
// travellers × requirements, who is complete and who is holding the group back.
import { DOCUMENT_CHECK_STATUSES, type DocumentCheckStatus } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { forbidden, notFound, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams, zOptText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { byDeparture, byTraveller, type ChecklistItem, type Completeness, completeness, ensureChecks, groupByTraveller, loadChecklist, SETTLED_STATUSES } from './checklist';
import { effectiveRequirements } from './requirements';
import { daysBetween, displayName, LIVE_TRAVELLER_SQL, loadDeparture, loadTraveller, mustExist, TRAVELLER_FROM } from './shared';

const statusBody = z.strictObject({
  to: z.enum(DOCUMENT_CHECK_STATUSES),
  note: zOptText,
  person_document_id: zId.nullish(),
});

const isSettled = (status: DocumentCheckStatus) => SETTLED_STATUSES.includes(status);

interface BoardTraveller extends Row {
  cells: (ChecklistItem | null)[];
  completeness: Completeness;
}

export function registerCheckRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/travellers/:id/document-checks', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const traveller = await loadTraveller(ctx, params.id);
      const items = await loadChecklist(ctx.db, ctx.settings, byTraveller(traveller.id), false);
      return { traveller, items, total: items.length, completeness: completeness(items) };
    },
  });

  route(app, {
    // Taking a paper in at the counter is everyday work; saying it is good, or that it is not needed, is the visa desk's call.
    method: 'POST', url: '/document-checks/:id/status', permission: ['visa.read', 'visa.write'], params: zIdParams, body: statusBody,
    handler: async (ctx, { params, body }) => {
      const check = await ctx.db.maybeOne(
        `SELECT dc.*, r.code, r.label, r.document_kind
         FROM document_check dc JOIN document_requirement r ON r.id = dc.requirement_id
         WHERE dc.id = $1 FOR UPDATE OF dc`,
        [params.id],
      );
      if (!check) throw notFound('Document check');
      const traveller = await loadTraveller(ctx, check.booking_traveller_id);
      const to = body.to;
      if (isSettled(to) || isSettled(check.status)) ctx.require('visa.write');
      else if (!ctx.can('visa.write') && !ctx.can('bookings.write')) throw forbidden();

      if (!traveller.is_live) throw ruleViolation('not_travelling', 'This traveller no longer travels: their documents are not followed any more.');
      const applies = (await loadChecklist(ctx.db, ctx.settings, byTraveller(traveller.id), true)).some((i) => i.id === check.id);
      if (!applies) throw ruleViolation('check_not_applicable', 'This requirement no longer applies to the traveller.');
      if (to === 'rejected' && !body.note) throw ruleViolation('note_required', 'Say why the document is rejected.');

      let documentId: string | null = check.person_document_id;
      if (body.person_document_id !== undefined) {
        documentId = body.person_document_id;
        if (documentId) {
          const document = await mustExist(ctx.db, 'person_document', documentId, 'Document');
          if (document.person_id !== traveller.person_id) throw ruleViolation('document_not_of_traveller', "This document is on another person's file.");
          if (check.document_kind && document.kind !== check.document_kind) {
            throw ruleViolation('document_wrong_kind', `This requirement is satisfied by a document of kind ${check.document_kind}, not ${document.kind}.`, { expected: check.document_kind, got: document.kind });
          }
        }
      } else if (to === 'missing') {
        documentId = null;
      }
      // A note belongs to the status it was written for: it is kept only when the status does not move.
      const note = body.note !== undefined ? body.note : to === check.status ? check.note : null;

      const changed = to !== check.status || note !== check.note || documentId !== check.person_document_id;
      if (changed) {
        await ctx.db.update('document_check', check.id, { status: to, note, person_document_id: documentId, checked_by: ctx.userId, checked_at: ctx.now }, 'Document check');
        await ctx.audit('document_check.status_changed', 'document_check', check.id, `${check.label} — ${displayName(traveller)} (${traveller.booking_ref}) : ${check.status} → ${to}`, {
          from: check.status,
          to,
          booking_traveller_id: traveller.id,
          requirement_id: check.requirement_id,
          person_document_id: documentId,
        });
      }
      const item = (await loadChecklist(ctx.db, ctx.settings, byTraveller(traveller.id), true)).find((i) => i.id === check.id);
      if (!item) throw notFound('Document check');
      return item;
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/documents/auto-verify', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const scope = byDeparture(departure.id);
      await ensureChecks(ctx.db, scope);
      const passports = (await loadChecklist(ctx.db, ctx.settings, scope, true)).filter((i) => i.requirement.document_kind === 'passport');
      const waiting = passports.filter((i) => i.status === 'missing');
      const good = waiting.filter((i) => i.id !== null && i.auto?.valid === true && i.auto.person_document_id !== null);
      if (good.length > 0) {
        // "Received", never "verified": the machine saw a valid passport on file, a person has not looked at it yet.
        await ctx.db.exec(
          `UPDATE document_check dc SET status = 'received', person_document_id = m.document_id, checked_by = $3, checked_at = $4
           FROM unnest($1::uuid[], $2::uuid[]) AS m(check_id, document_id)
           WHERE dc.id = m.check_id AND dc.status = 'missing'`,
          [good.map((i) => i.id), good.map((i) => i.auto?.person_document_id), ctx.userId, ctx.now],
        );
        for (const i of good) {
          await ctx.audit('document_check.status_changed', 'document_check', i.id, `${i.requirement.label} : missing → received (passeport valide au dossier)`, {
            from: 'missing',
            to: 'received',
            auto: true,
            booking_traveller_id: i.booking_traveller_id,
            requirement_id: i.requirement_id,
            person_document_id: i.auto?.person_document_id,
          });
        }
      }
      return {
        received: good.length,
        checks: good.map((i) => ({ id: i.id, booking_traveller_id: i.booking_traveller_id, requirement_id: i.requirement_id, person_document_id: i.auto?.person_document_id })),
        not_valid: waiting
          .filter((i) => !good.includes(i))
          .map((i) => ({ id: i.id, booking_traveller_id: i.booking_traveller_id, requirement_id: i.requirement_id, reason: i.auto?.reason ?? null, expires_on: i.auto?.expires_on ?? null, required_until: i.auto?.required_until ?? null })),
      };
    },
  });

  route(app, {
    method: 'GET', url: '/departures/:id/documents', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const list = await effectiveRequirements(ctx.db, departure);
      const people = await ctx.db.query(
        `SELECT bt.id AS traveller_id, bt.booking_id, b.ref AS booking_ref, bt.person_id, bt.pax_type, bt.is_lead,
                p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.sex, p.birth_date, p.phone
         ${TRAVELLER_FROM}
         WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
         ORDER BY p.last_name, p.first_name, bt.id`,
        [departure.id],
      );
      const byPerson = groupByTraveller(await loadChecklist(ctx.db, ctx.settings, byDeparture(departure.id), true));
      const columns = list.items.map((r) => ({ requirement: r, applies_to_count: 0, counts: Object.fromEntries(DOCUMENT_CHECK_STATUSES.map((s) => [s, 0])) as Record<DocumentCheckStatus, number> }));

      let mandatoryTotal = 0;
      let mandatoryDone = 0;
      const travellers = people.map((person): BoardTraveller => {
        const items = byPerson.get(person.traveller_id) ?? [];
        // One cell per column of `requirements`; null where the requirement does not apply to this traveller.
        const cells: (ChecklistItem | null)[] = columns.map((column) => {
          const item = items.find((i) => i.requirement_id === column.requirement.id) ?? null;
          if (item) {
            column.applies_to_count += 1;
            column.counts[item.status] += 1;
          }
          return item;
        });
        const done = completeness(items);
        mandatoryTotal += done.mandatory_total;
        mandatoryDone += done.mandatory_done;
        return { ...person, cells, completeness: done };
      });
      const complete = travellers.filter((t) => t.completeness.complete).length;
      const today = await agencyToday(ctx.db, ctx.agencyId);
      return {
        departure: {
          id: departure.id,
          code: departure.code,
          title: departure.title,
          title_ar: departure.title_ar,
          kind: departure.kind,
          status: departure.status,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          documents_deadline: departure.documents_deadline,
          days_to_documents_deadline: departure.documents_deadline ? daysBetween(today, departure.documents_deadline) : null,
        },
        requirements_source: list.source,
        requirements: columns.map((c) => ({ ...c.requirement, applies_to_count: c.applies_to_count, counts: c.counts })),
        travellers,
        totals: {
          travellers: travellers.length,
          complete,
          incomplete: travellers.length - complete,
          mandatory_total: mandatoryTotal,
          mandatory_done: mandatoryDone,
          percent: mandatoryTotal === 0 ? 100 : Math.floor((mandatoryDone * 100) / mandatoryTotal),
        },
        blocking: travellers
          .filter((t) => !t.completeness.complete)
          .map((t) => ({ traveller_id: t.traveller_id, booking_id: t.booking_id, booking_ref: t.booking_ref, first_name: t.first_name, last_name: t.last_name, phone: t.phone, missing: t.completeness.blocking })),
      };
    },
  });
}
