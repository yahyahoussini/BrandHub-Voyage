// Brings the commission entries of one booking file in line with the file as it is now. One function, used by the
// booking hook and by the recompute endpoints: running it again changes nothing.
//
// Per earner of the file (its partner, its sales user, each supplier of its lines) there is at most one working
// entry (pending or earned). What a paid settlement already holds is never touched: if more is due now, the working
// entry carries the complement; if less is due, the difference is a deduction (is_deduction, status 'cancelled')
// that the earner's next settlement takes back.
import { formatMoney } from '@voyage/shared';
import type { Row } from '../../core/db';
import type { WorkCtx } from '../../core/http';
import { chooseCommission, type Chosen, type CommissionRule, type Direction, directionOf, type Earner, type FileFacts } from './compute';

export interface SyncResult {
  booking_id: string;
  /** Entries created, changed, cancelled or removed by this run. 0 when everything was already right. */
  changed: number;
}

const round = (value: number): number => Math.round(value);

function sumOf(rows: Row[]): number {
  return rows.reduce((total, row) => total + (row.amount_minor as number), 0);
}

function earnerOf(row: Row): Earner | null {
  if (row.partner_id) return { kind: 'partner', id: row.partner_id };
  if (row.user_id) return { kind: 'user', id: row.user_id };
  if (row.supplier_id) return { kind: 'supplier', id: row.supplier_id };
  return null;
}

function keyOf(earner: Earner): string {
  return `${earner.kind}:${earner.id}`;
}

function earnerColumns(earner: Earner): Row {
  return {
    partner_id: earner.kind === 'partner' ? earner.id : null,
    user_id: earner.kind === 'user' ? earner.id : null,
    supplier_id: earner.kind === 'supplier' ? earner.id : null,
  };
}

/** The file as the commission arithmetic reads it. Costs are kept in dirhams by the other modules: they are brought to the file's currency. */
async function loadFacts(ctx: WorkCtx, booking: Row, lines: Row[]): Promise<FileFacts> {
  const currency = booking.currency as string;
  const rate =
    currency === 'MAD'
      ? 1
      : await ctx.db.scalar<number>('SELECT rate_to_mad FROM fx_rate WHERE currency = $1 AND valid_on <= $2::date ORDER BY valid_on DESC LIMIT 1', [currency, booking.today]);
  const fromMad = (mad: number): number => (rate ? round(mad / rate) : 0);

  const pax = await ctx.db.one<{ pax: number; travellers: number }>(
    `SELECT count(*) FILTER (WHERE pax_type <> 'infant')::int AS pax, count(*)::int AS travellers FROM booking_traveller WHERE booking_id = $1 AND status = 'active'`,
    [booking.id],
  );

  let packageCost: number | null = 0;
  let packageNote: string | null = null;
  if (booking.departure_id) {
    // What counts per kind of cost: the actual lines once the kind has any, else its budget (as the departure's P&L reads it).
    const costs = await ctx.db.one<{ effective: number; kinds: number }>(
      `SELECT coalesce(sum(CASE WHEN k.has_actual THEN k.actual ELSE k.estimated END), 0)::bigint AS effective, count(*)::int AS kinds
       FROM (SELECT c.kind, coalesce(sum(c.total_mad_minor) FILTER (WHERE NOT c.is_actual), 0) AS estimated,
                    coalesce(sum(c.total_mad_minor) FILTER (WHERE c.is_actual), 0) AS actual, bool_or(c.is_actual) AS has_actual
             FROM departure_cost c WHERE c.departure_id = $1 GROUP BY c.kind) k`,
      [booking.departure_id],
    );
    const confirmed = (await ctx.db.scalar<number>('SELECT pax_confirmed FROM v_departure_summary WHERE departure_id = $1', [booking.departure_id])) ?? 0;
    if (costs.kinds === 0) {
      packageCost = null;
      packageNote = 'Aucun coût saisi sur le départ : la marge est inconnue';
    } else if (confirmed <= 0) {
      packageCost = null;
      packageNote = 'Aucun voyageur confirmé sur le départ : le coût par voyageur est inconnu';
    } else {
      packageCost = fromMad(round((costs.effective * pax.travellers) / confirmed));
    }
  }

  return {
    kind: booking.kind,
    departure_id: booking.departure_id ?? null,
    day: booking.rule_day,
    lines: lines.map((line) => ({ kind: line.kind, total_minor: line.total_minor, cost_minor: fromMad(line.cost_mad_minor), supplier_id: line.supplier_id ?? null })),
    discount_minor: booking.discount_minor,
    pax: pax.pax,
    costs_unknown: rate ? null : `Aucun taux de change enregistré pour ${currency} : la marge est inconnue`,
    package_cost_minor: packageCost,
    package_cost_note: packageNote,
  };
}

interface Group {
  earner: Earner;
  direction: Direction;
  target: Chosen | null;
  rows: Row[];
}

export async function syncBookingCommissions(ctx: WorkCtx, bookingId: string): Promise<SyncResult> {
  const result: SyncResult = { booking_id: bookingId, changed: 0 };
  const booking = await ctx.db.maybeOne(
    `SELECT b.*, to_char((coalesce(b.confirmed_at, now()) AT TIME ZONE a.timezone)::date, 'YYYY-MM-DD') AS rule_day,
            to_char((now() AT TIME ZONE a.timezone)::date, 'YYYY-MM-DD') AS today
     FROM booking b JOIN agency a ON a.id = b.agency_id WHERE b.id = $1 FOR UPDATE OF b`,
    [bookingId],
  );
  if (!booking) return result;

  const existing = await ctx.db.query(
    `SELECT e.*, s.status AS settlement_status FROM commission_entry e LEFT JOIN commission_settlement s ON s.id = e.settlement_id
     WHERE e.booking_id = $1 ORDER BY e.created_at, e.id FOR UPDATE OF e`,
    [booking.id],
  );
  const rules = await ctx.db.query<CommissionRule & Row>('SELECT * FROM commission_rule WHERE is_active');
  // The usual file of an agency that pays no commissions: nothing to compute, nothing to correct.
  if (existing.length === 0 && rules.length === 0 && !booking.partner_id) return result;

  const live = booking.status === 'confirmed' || booking.status === 'completed';
  const groups = new Map<string, Group>();
  const groupOf = (earner: Earner): Group => {
    let group = groups.get(keyOf(earner));
    if (!group) {
      group = { earner, direction: directionOf(earner), target: null, rows: [] };
      groups.set(keyOf(earner), group);
    }
    return group;
  };
  for (const row of existing) {
    const earner = earnerOf(row);
    if (earner) groupOf(earner).rows.push(row);
  }

  if (live) {
    const lines = await ctx.db.query(
      `SELECT kind, total_minor, cost_mad_minor, supplier_id FROM booking_line WHERE booking_id = $1 AND status <> 'cancelled' AND kind <> 'penalty'`,
      [booking.id],
    );
    const earners: Earner[] = [];
    if (booking.partner_id) earners.push({ kind: 'partner', id: booking.partner_id });
    if (booking.sales_user_id) earners.push({ kind: 'user', id: booking.sales_user_id });
    for (const supplierId of new Set(lines.map((line) => line.supplier_id as string | null))) if (supplierId) earners.push({ kind: 'supplier', id: supplierId });

    const partner = booking.partner_id ? await ctx.db.maybeOne('SELECT default_rate_bp, default_fixed_minor FROM partner WHERE id = $1', [booking.partner_id]) : null;
    const facts = await loadFacts(ctx, booking, lines);
    for (const earner of earners) {
      const chosen = chooseCommission(rules, earner, facts, earner.kind === 'partner' ? (partner as { default_rate_bp: number | null; default_fixed_minor: number | null } | null) : null);
      if (chosen) groupOf(earner).target = chosen;
    }
  }
  if (groups.size === 0) return result;

  const balance = (await ctx.db.scalar<number>('SELECT balance_minor FROM v_booking_balance WHERE booking_id = $1', [booking.id])) ?? 0;
  const fullyPaid = balance <= 0;
  const currency = booking.currency as string;
  const money = (minor: number): string => formatMoney(minor, currency);
  const drafts = new Set<string>();
  const inDraft = (row: Row): boolean => Boolean(row.settlement_id) && row.settlement_status === 'draft';
  const why = booking.status === 'cancelled' ? 'Dossier annulé' : live ? 'Aucune règle de commission ne s’applique plus' : 'Dossier non confirmé';

  const cancel = async (row: Row, reason: string): Promise<void> => {
    if (inDraft(row)) drafts.add(row.settlement_id);
    await ctx.db.update('commission_entry', row.id, { status: 'cancelled', earned_at: null, settlement_id: null, notes: reason }, 'Commission entry');
    await ctx.audit('commission_entry.cancelled', 'commission_entry', row.id, `Commission de ${money(row.amount_minor)} annulée sur ${booking.ref}`, {
      booking_id: booking.id, reason, amount_minor: row.amount_minor, status_before: row.status,
    });
    result.changed += 1;
  };

  for (const group of groups.values()) {
    const { earner, direction, target, rows } = group;
    const locked = rows.filter((row) => !row.is_deduction && row.status === 'settled');
    const takenBack = rows.filter((row) => row.is_deduction && row.settlement_status === 'paid');
    const openDeductions = rows.filter((row) => row.is_deduction && row.settlement_status !== 'paid');
    const open = rows.filter((row) => !row.is_deduction && (row.status === 'pending' || row.status === 'earned'));
    const dead = rows.filter((row) => !row.is_deduction && row.status === 'cancelled');

    // What paid settlements already hold for this earner on this file, and what is due now.
    const settledNet = sumOf(locked) - sumOf(takenBack);
    const due = target ? target.amount_minor : 0;
    const workingAmount = settledNet > 0 ? Math.max(due - settledNet, 0) : due;
    const wantWorking = target !== null && (settledNet <= 0 || workingAmount > 0);
    const deduction = Math.max(settledNet - due, 0);

    if (target && wantWorking) {
      const status = fullyPaid ? 'earned' : 'pending';
      const notes =
        [
          target.note,
          target.source === 'partner_default' ? 'Taux par défaut du partenaire' : null,
          settledNet > 0 ? `Complément : ${money(due)} dus, ${money(settledNet)} déjà réglés` : null,
        ]
          .filter(Boolean)
          .join(' · ') || null;
      const values: Row = { rule_id: target.rule_id, basis: target.basis, basis_minor: target.basis_minor, rate_bp: target.rate_bp, amount_minor: workingAmount, status, notes };
      const row = open[0] ?? dead[dead.length - 1];
      if (!row) {
        const created = await ctx.db.insert('commission_entry', {
          booking_id: booking.id, direction, ...earnerColumns(earner), ...values, earned_at: status === 'earned' ? ctx.now : null,
        });
        await ctx.audit('commission_entry.created', 'commission_entry', created.id, `Commission de ${money(workingAmount)} sur ${booking.ref}`, {
          booking_id: booking.id, direction, ...earnerColumns(earner), ...values,
        });
        result.changed += 1;
      } else {
        const changes: Row = {};
        for (const [key, value] of Object.entries(values)) if ((row[key] ?? null) !== value) changes[key] = value;
        if (Object.keys(changes).length > 0) {
          if (changes.status !== undefined) changes.earned_at = status === 'earned' ? ctx.now : null;
          if (inDraft(row)) {
            // A draft statement only holds what is due: an entry that is no longer earned leaves it, a new amount changes its total.
            drafts.add(row.settlement_id);
            if (status !== 'earned') changes.settlement_id = null;
          }
          await ctx.db.update('commission_entry', row.id, changes, 'Commission entry');
          const action =
            changes.status === undefined ? 'commission_entry.recomputed'
            : row.status === 'cancelled' ? 'commission_entry.reopened'
            : status === 'earned' ? 'commission_entry.earned'
            : 'commission_entry.pending';
          await ctx.audit(action, 'commission_entry', row.id, `Commission de ${money(workingAmount)} sur ${booking.ref} : ${status === 'earned' ? 'acquise' : 'en attente'}`, {
            booking_id: booking.id, before: { status: row.status, amount_minor: row.amount_minor }, after: { status, amount_minor: workingAmount }, changes,
          });
          result.changed += 1;
        }
      }
      // One working entry per earner: anything else still open is a leftover (a voided statement gives its entries back).
      for (const extra of open.slice(1)) await cancel(extra, 'Regroupée avec l’écriture en cours');
    } else {
      const reason = target ? `Déjà réglée : ${money(settledNet)} pour ${money(due)} dus` : why;
      for (const row of open) await cancel(row, reason);
    }

    if (deduction > 0) {
      const notes = `${target ? `Commission réduite : ${money(due)} dus` : why}, ${money(settledNet)} déjà réglés — à déduire du prochain relevé`;
      const row = openDeductions[0];
      if (!row) {
        const created = await ctx.db.insert('commission_entry', {
          booking_id: booking.id, direction, ...earnerColumns(earner), rule_id: null, basis: 'correction', basis_minor: settledNet, rate_bp: null,
          amount_minor: deduction, status: 'cancelled', is_deduction: true, notes,
        });
        await ctx.audit('commission_deduction.created', 'commission_entry', created.id, `Déduction de ${money(deduction)} sur ${booking.ref}`, {
          booking_id: booking.id, direction, ...earnerColumns(earner), amount_minor: deduction, settled_minor: settledNet, due_minor: due,
        });
        result.changed += 1;
      } else if (row.amount_minor !== deduction) {
        if (inDraft(row)) drafts.add(row.settlement_id);
        await ctx.db.update('commission_entry', row.id, { amount_minor: deduction, basis_minor: settledNet, notes }, 'Commission entry');
        await ctx.audit('commission_deduction.updated', 'commission_entry', row.id, `Déduction de ${money(deduction)} sur ${booking.ref}`, {
          booking_id: booking.id, before_minor: row.amount_minor, amount_minor: deduction, settled_minor: settledNet, due_minor: due,
        });
        result.changed += 1;
      }
    }
    // A deduction nobody took back yet disappears when nothing is to be deducted any more (or when two were left open).
    for (const row of deduction > 0 ? openDeductions.slice(1) : openDeductions) {
      if (inDraft(row)) drafts.add(row.settlement_id);
      await ctx.db.remove('commission_entry', row.id, 'Commission entry');
      await ctx.audit('commission_deduction.removed', 'commission_entry', row.id, `Déduction de ${money(row.amount_minor)} retirée sur ${booking.ref}`, {
        booking_id: booking.id, amount_minor: row.amount_minor, due_minor: due, settled_minor: settledNet,
      });
      result.changed += 1;
    }
  }

  if (drafts.size > 0) await refreshDraftTotals(ctx, [...drafts]);
  return result;
}

/** A draft statement is worth its earned entries less the deductions it takes back. */
async function refreshDraftTotals(ctx: WorkCtx, settlementIds: string[]): Promise<void> {
  await ctx.db.exec(
    `UPDATE commission_settlement s SET total_minor = (
         SELECT coalesce(sum(CASE WHEN e.is_deduction THEN -e.amount_minor ELSE e.amount_minor END), 0)::bigint FROM commission_entry e WHERE e.settlement_id = s.id)
     WHERE s.id = ANY($1::uuid[]) AND s.status = 'draft'`,
    [settlementIds],
  );
}
