// The arithmetic of a commission, free of any database: which rule wins for an earner of a booking file,
// and what that rule is worth on the file. Everything here is a pure function of its arguments.
import { percentOf } from '@voyage/shared';

export type Direction = 'payable' | 'receivable';
export type EarnerKind = 'partner' | 'user' | 'supplier';
export type Basis = 'percent_of_sale' | 'percent_of_margin' | 'fixed_per_pax' | 'fixed_per_booking';

/** Who a commission is for: the partner who brought the file, the user who sold it, or a supplier who pays the agency. */
export interface Earner {
  kind: EarnerKind;
  id: string;
}

export interface CommissionRule {
  id: string;
  name: string;
  direction: Direction;
  partner_id: string | null;
  user_id: string | null;
  supplier_id: string | null;
  booking_kind: string | null;
  departure_id: string | null;
  line_kind: string | null;
  basis: Basis;
  rate_bp: number | null;
  fixed_minor: number | null;
  priority: number;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  created_at: string | Date;
}

export interface FileLine {
  kind: string;
  total_minor: number;
  /** What the line costs the agency, in the file's currency. */
  cost_minor: number;
  supplier_id: string | null;
}

/** What a booking file looks like to the commission arithmetic. Amounts are in the file's currency. */
export interface FileFacts {
  kind: string;
  departure_id: string | null;
  /** The day rules are judged on: the day the file was confirmed, on the agency's calendar. */
  day: string;
  /** Live lines (not cancelled), penalties left out. */
  lines: FileLine[];
  discount_minor: number;
  /** Active adults and children. Infants do not count. */
  pax: number;
  /** Why line costs cannot be expressed in the file's currency (no exchange rate), or null when they can. */
  costs_unknown: string | null;
  /** For a seat on a departure: this file's share of the departure's costs. Null when it is not known (see package_cost_note). 0 for a file without departure. */
  package_cost_minor: number | null;
  package_cost_note: string | null;
}

/** The terms a commission is computed with: a rule's, or the partner's own default. */
export interface Term {
  rule_id: string | null;
  source: 'rule' | 'partner_default';
  basis: Basis;
  rate_bp: number | null;
  fixed_minor: number | null;
  line_kind: string | null;
}

export interface Computed {
  basis: Basis;
  /** The sale or margin a percentage applies to; for a fixed basis, the fixed amount itself. */
  basis_minor: number;
  rate_bp: number | null;
  amount_minor: number;
  note: string | null;
}

export interface Chosen extends Computed {
  rule_id: string | null;
  source: 'rule' | 'partner_default';
}

export function directionOf(earner: Earner): Direction {
  return earner.kind === 'supplier' ? 'receivable' : 'payable';
}

/** Does the rule speak about this earner at all? A payable rule naming nobody is for any partner. */
export function ruleIsFor(rule: CommissionRule, earner: Earner): boolean {
  if (rule.direction !== directionOf(earner)) return false;
  if (earner.kind === 'supplier') return rule.supplier_id === earner.id;
  if (rule.supplier_id) return false;
  if (earner.kind === 'user') return rule.user_id === earner.id && !rule.partner_id;
  return !rule.user_id && (rule.partner_id === earner.id || rule.partner_id === null);
}

/** Active, valid on the file's day, for this earner, and its scope matches the file. */
export function ruleApplies(rule: CommissionRule, earner: Earner, facts: FileFacts): boolean {
  if (!rule.is_active || !ruleIsFor(rule, earner)) return false;
  if (rule.valid_from && rule.valid_from > facts.day) return false;
  if (rule.valid_to && rule.valid_to < facts.day) return false;
  if (rule.booking_kind && rule.booking_kind !== facts.kind) return false;
  if (rule.departure_id && rule.departure_id !== facts.departure_id) return false;
  if (rule.line_kind && !scopeLines(rule.line_kind, earner, facts).length) return false;
  return true;
}

/** Departure > booking kind > nothing; naming a kind of line adds to any of them. */
export function specificity(rule: Pick<CommissionRule, 'departure_id' | 'booking_kind' | 'line_kind'>): number {
  return (rule.departure_id ? 4 : 0) + (rule.booking_kind ? 2 : 0) + (rule.line_kind ? 1 : 0);
}

function namesEarner(rule: CommissionRule): number {
  return rule.partner_id || rule.user_id || rule.supplier_id ? 1 : 0;
}

function time(value: string | Date): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/**
 * Negative when `a` wins over `b`: highest priority, then most specific scope, then a rule that names the earner
 * over the rule for any partner, then the newest; the id settles what is still equal so the choice never flips.
 */
export function compareRules(a: CommissionRule, b: CommissionRule): number {
  return (
    b.priority - a.priority ||
    specificity(b) - specificity(a) ||
    namesEarner(b) - namesEarner(a) ||
    time(b.created_at) - time(a.created_at) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** The one rule that applies to this earner on this file, or null. */
export function pickRule(rules: CommissionRule[], earner: Earner, facts: FileFacts): CommissionRule | null {
  const candidates = rules.filter((rule) => ruleApplies(rule, earner, facts)).sort(compareRules);
  return candidates[0] ?? null;
}

export function termOfRule(rule: CommissionRule): Term {
  return { rule_id: rule.id, source: 'rule', basis: rule.basis, rate_bp: rule.rate_bp, fixed_minor: rule.fixed_minor, line_kind: rule.line_kind };
}

/** A partner's own default: a rate on the sale, else a fixed amount per traveller. Null when the partner has neither. */
export function partnerDefaultTerm(partner: { default_rate_bp: number | null; default_fixed_minor: number | null }): Term | null {
  if (partner.default_rate_bp !== null && partner.default_rate_bp !== undefined) {
    return { rule_id: null, source: 'partner_default', basis: 'percent_of_sale', rate_bp: partner.default_rate_bp, fixed_minor: null, line_kind: null };
  }
  if (partner.default_fixed_minor !== null && partner.default_fixed_minor !== undefined) {
    return { rule_id: null, source: 'partner_default', basis: 'fixed_per_pax', rate_bp: null, fixed_minor: partner.default_fixed_minor, line_kind: null };
  }
  return null;
}

/** The lines a commission looks at: a supplier's own lines for a supplier, every line otherwise; one kind only when the rule names it. */
function scopeLines(lineKind: string | null, earner: Earner, facts: FileFacts): FileLine[] {
  return facts.lines.filter((line) => (earner.kind !== 'supplier' || line.supplier_id === earner.id) && (!lineKind || line.kind === lineKind));
}

function sum(lines: FileLine[], field: 'total_minor' | 'cost_minor'): number {
  return lines.reduce((total, line) => total + line[field], 0);
}

/** part / whole of an amount, rounded half up, exact for any size. */
function share(amount: number, part: number, whole: number): number {
  if (whole <= 0 || part <= 0 || amount <= 0) return 0;
  return Number((BigInt(amount) * BigInt(part) + BigInt(whole) / 2n) / BigInt(whole));
}

/** Sale of the lines in scope after the file's discount: the whole discount when every line is in scope, its share otherwise. */
export function saleBase(lineKind: string | null, earner: Earner, facts: FileFacts): number {
  const scope = scopeLines(lineKind, earner, facts);
  const part = sum(scope, 'total_minor');
  const everything = scope.length === facts.lines.length;
  const discount = everything ? facts.discount_minor : share(facts.discount_minor, part, sum(facts.lines, 'total_minor'));
  return Math.max(part - discount, 0);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What the terms are worth on the file. Never negative; a margin that cannot be known is worth 0 and says why. */
export function computeCommission(term: Term, earner: Earner, facts: FileFacts): Computed {
  if (term.basis === 'fixed_per_booking') {
    const fixed = term.fixed_minor ?? 0;
    return { basis: term.basis, basis_minor: fixed, rate_bp: null, amount_minor: fixed, note: null };
  }
  if (term.basis === 'fixed_per_pax') {
    const fixed = term.fixed_minor ?? 0;
    return { basis: term.basis, basis_minor: fixed, rate_bp: null, amount_minor: fixed * facts.pax, note: plural(facts.pax, 'voyageur', 'voyageurs') };
  }

  const rate = term.rate_bp ?? 0;
  const sale = saleBase(term.line_kind, earner, facts);
  if (term.basis === 'percent_of_sale') {
    return { basis: term.basis, basis_minor: sale, rate_bp: rate, amount_minor: percentOf(sale, rate), note: null };
  }

  // Margin: the sale in scope less what it costs. The costs of a seat on a departure are the departure's, shared per traveller.
  if (facts.costs_unknown) return { basis: term.basis, basis_minor: 0, rate_bp: rate, amount_minor: 0, note: facts.costs_unknown };
  let cost = sum(scopeLines(term.line_kind, earner, facts), 'cost_minor');
  const packageInScope = facts.departure_id !== null && earner.kind !== 'supplier' && (!term.line_kind || term.line_kind === 'package');
  if (packageInScope) {
    if (facts.package_cost_minor === null) {
      return { basis: term.basis, basis_minor: 0, rate_bp: rate, amount_minor: 0, note: facts.package_cost_note ?? 'Coûts du départ inconnus' };
    }
    cost += facts.package_cost_minor;
  }
  const margin = Math.max(sale - cost, 0);
  return { basis: term.basis, basis_minor: margin, rate_bp: rate, amount_minor: percentOf(margin, rate), note: sale - cost < 0 ? 'Marge négative' : null };
}

/**
 * The commission of one earner on one file: the best rule, else (for a partner) the partner's own default.
 * Null when nothing applies: no commission is due and no entry is written.
 */
export function chooseCommission(
  rules: CommissionRule[],
  earner: Earner,
  facts: FileFacts,
  partnerDefault: { default_rate_bp: number | null; default_fixed_minor: number | null } | null = null,
): Chosen | null {
  const rule = pickRule(rules, earner, facts);
  const term = rule ? termOfRule(rule) : earner.kind === 'partner' && partnerDefault ? partnerDefaultTerm(partnerDefault) : null;
  if (!term) return null;
  return { ...computeCommission(term, earner, facts), rule_id: term.rule_id, source: term.source };
}
