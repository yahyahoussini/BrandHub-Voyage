// Which rule wins and what it is worth: the pure arithmetic of commissions, without a database.
import { describe, expect, it } from 'vitest';
import {
  chooseCommission, compareRules, computeCommission, type CommissionRule, type Earner, type FileFacts, partnerDefaultTerm, pickRule, ruleApplies, saleBase,
  specificity, termOfRule,
} from '../src/modules/commissions/compute';

const PARTNER: Earner = { kind: 'partner', id: 'partner-1' };
const USER: Earner = { kind: 'user', id: 'user-1' };
const SUPPLIER: Earner = { kind: 'supplier', id: 'supplier-1' };

let seq = 0;
function rule(over: Partial<CommissionRule> = {}): CommissionRule {
  seq += 1;
  return {
    id: `rule-${String(seq).padStart(4, '0')}`,
    name: `Règle ${seq}`,
    direction: 'payable',
    partner_id: null,
    user_id: null,
    supplier_id: null,
    booking_kind: null,
    departure_id: null,
    line_kind: null,
    basis: 'percent_of_sale',
    rate_bp: 500,
    fixed_minor: null,
    priority: 0,
    valid_from: null,
    valid_to: null,
    is_active: true,
    created_at: '2026-01-01T10:00:00Z',
    ...over,
  };
}

function facts(over: Partial<FileFacts> = {}): FileFacts {
  return {
    kind: 'umrah',
    departure_id: 'dep-1',
    day: '2026-03-10',
    lines: [
      { kind: 'package', total_minor: 1_770_000, cost_minor: 0, supplier_id: null },
      { kind: 'package', total_minor: 1_770_000, cost_minor: 0, supplier_id: null },
    ],
    discount_minor: 0,
    pax: 2,
    costs_unknown: null,
    package_cost_minor: 2_400_000,
    package_cost_note: null,
    ...over,
  };
}

describe('commission rules — which one applies', () => {
  it('a payable rule naming nobody is for any partner, never for a user or a supplier', () => {
    const generic = rule();
    expect(ruleApplies(generic, PARTNER, facts())).toBe(true);
    expect(ruleApplies(generic, USER, facts())).toBe(false);
    expect(ruleApplies(generic, SUPPLIER, facts())).toBe(false);
  });

  it('a rule naming someone is for them only', () => {
    expect(ruleApplies(rule({ partner_id: 'partner-1' }), PARTNER, facts())).toBe(true);
    expect(ruleApplies(rule({ partner_id: 'partner-2' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ user_id: 'user-1' }), USER, facts())).toBe(true);
    expect(ruleApplies(rule({ user_id: 'user-1' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ direction: 'receivable', supplier_id: 'supplier-1' }), SUPPLIER, facts({ lines: [{ kind: 'flight', total_minor: 500_000, cost_minor: 450_000, supplier_id: 'supplier-1' }] }))).toBe(true);
    expect(ruleApplies(rule({ direction: 'receivable', supplier_id: 'supplier-1' }), PARTNER, facts())).toBe(false);
  });

  it('inactive rules, rules outside their dates and rules of another scope do not apply', () => {
    expect(ruleApplies(rule({ is_active: false }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ valid_from: '2026-03-11' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ valid_to: '2026-03-09' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ valid_from: '2026-03-10', valid_to: '2026-03-10' }), PARTNER, facts())).toBe(true);
    expect(ruleApplies(rule({ booking_kind: 'organised_tour' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ departure_id: 'dep-2' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ line_kind: 'flight' }), PARTNER, facts())).toBe(false);
    expect(ruleApplies(rule({ line_kind: 'package' }), PARTNER, facts())).toBe(true);
  });

  it('specificity: departure > booking kind > nothing, and a kind of line adds', () => {
    expect(specificity(rule())).toBe(0);
    expect(specificity(rule({ line_kind: 'package' }))).toBe(1);
    expect(specificity(rule({ booking_kind: 'umrah' }))).toBe(2);
    expect(specificity(rule({ booking_kind: 'umrah', line_kind: 'package' }))).toBe(3);
    expect(specificity(rule({ departure_id: 'dep-1' }))).toBe(4);
    expect(specificity(rule({ departure_id: 'dep-1' }))).toBeGreaterThan(specificity(rule({ booking_kind: 'umrah', line_kind: 'package' })));
  });

  it('the highest priority wins, even over a more specific rule', () => {
    const specific = rule({ departure_id: 'dep-1', priority: 0, rate_bp: 300 });
    const urgent = rule({ priority: 10, rate_bp: 800 });
    expect(pickRule([specific, urgent], PARTNER, facts())?.id).toBe(urgent.id);
  });

  it('at equal priority the most specific scope wins', () => {
    const anySale = rule({ rate_bp: 300 });
    const umrah = rule({ booking_kind: 'umrah', rate_bp: 400 });
    const departure = rule({ departure_id: 'dep-1', rate_bp: 500 });
    const departureLine = rule({ departure_id: 'dep-1', line_kind: 'package', rate_bp: 600 });
    expect(pickRule([anySale, umrah], PARTNER, facts())?.id).toBe(umrah.id);
    expect(pickRule([umrah, departure, anySale], PARTNER, facts())?.id).toBe(departure.id);
    expect(pickRule([departure, departureLine, umrah], PARTNER, facts())?.id).toBe(departureLine.id);
    // On another departure only the kind and the general rule are left.
    expect(pickRule([departure, departureLine, umrah, anySale], PARTNER, facts({ departure_id: 'dep-9' }))?.id).toBe(umrah.id);
  });

  it('at equal priority and scope a rule naming the partner beats the rule for any partner, then the newest wins', () => {
    const generic = rule({ rate_bp: 300, created_at: '2026-02-01T00:00:00Z' });
    const named = rule({ partner_id: 'partner-1', rate_bp: 700, created_at: '2026-01-01T00:00:00Z' });
    expect(pickRule([generic, named], PARTNER, facts())?.id).toBe(named.id);

    const older = rule({ partner_id: 'partner-1', created_at: '2026-01-01T00:00:00Z' });
    const newer = rule({ partner_id: 'partner-1', created_at: '2026-02-15T00:00:00Z' });
    expect(pickRule([older, newer], PARTNER, facts())?.id).toBe(newer.id);
    expect(compareRules(newer, older)).toBeLessThan(0);
  });

  it('the choice is stable when everything is equal, and null when nothing applies', () => {
    const a = rule({ id: 'rule-a' });
    const b = rule({ id: 'rule-b' });
    expect(pickRule([b, a], PARTNER, facts())?.id).toBe('rule-a');
    expect(pickRule([a, b], PARTNER, facts())?.id).toBe('rule-a');
    expect(pickRule([rule({ user_id: 'user-2' })], USER, facts())).toBeNull();
  });
});

describe('commission rules — what a rule is worth', () => {
  it('percent of sale: the lines after the discount, penalties never in', () => {
    const file = facts({ discount_minor: 140_000 });
    const got = computeCommission(termOfRule(rule({ rate_bp: 500 })), PARTNER, file);
    expect(got).toMatchObject({ basis: 'percent_of_sale', basis_minor: 3_400_000, rate_bp: 500, amount_minor: 170_000, note: null });
  });

  it('a rule limited to a kind of line takes those lines and their share of the discount', () => {
    const file = facts({
      lines: [
        { kind: 'package', total_minor: 3_000_000, cost_minor: 0, supplier_id: null },
        { kind: 'visa', total_minor: 1_000_000, cost_minor: 600_000, supplier_id: null },
      ],
      discount_minor: 400_000,
    });
    expect(saleBase('visa', PARTNER, file)).toBe(900_000);
    expect(saleBase('package', PARTNER, file)).toBe(2_700_000);
    expect(saleBase(null, PARTNER, file)).toBe(3_600_000);
    expect(computeCommission(termOfRule(rule({ line_kind: 'visa', rate_bp: 1000 })), PARTNER, file).amount_minor).toBe(90_000);
  });

  it('fixed per traveller counts adults and children, fixed per file counts once', () => {
    const perPax = computeCommission(termOfRule(rule({ basis: 'fixed_per_pax', rate_bp: null, fixed_minor: 20_000 })), PARTNER, facts({ pax: 3 }));
    expect(perPax).toMatchObject({ amount_minor: 60_000, basis_minor: 20_000, rate_bp: null, note: '3 voyageurs' });
    const perFile = computeCommission(termOfRule(rule({ basis: 'fixed_per_booking', rate_bp: null, fixed_minor: 50_000 })), PARTNER, facts({ pax: 3 }));
    expect(perFile).toMatchObject({ amount_minor: 50_000, basis_minor: 50_000 });
  });

  it('percent of margin on a seat: sale less the file’s share of the departure’s costs', () => {
    const got = computeCommission(termOfRule(rule({ basis: 'percent_of_margin', rate_bp: 1000 })), PARTNER, facts());
    // 35 400 sold − 24 000 of costs = 11 400 of margin; 10 % = 1 140.
    expect(got).toMatchObject({ basis: 'percent_of_margin', basis_minor: 1_140_000, amount_minor: 114_000, note: null });
  });

  it('percent of margin stays 0 and says why while the departure has no costs', () => {
    const got = computeCommission(termOfRule(rule({ basis: 'percent_of_margin', rate_bp: 1000 })), PARTNER, facts({ package_cost_minor: null, package_cost_note: 'Aucun coût saisi sur le départ' }));
    expect(got).toMatchObject({ amount_minor: 0, basis_minor: 0, note: 'Aucun coût saisi sur le départ' });
  });

  it('percent of margin on a file sold line by line: sale less the cost of its lines; a loss earns nothing', () => {
    const file = facts({
      kind: 'single_service', departure_id: null, package_cost_minor: 0, pax: 1,
      lines: [
        { kind: 'flight', total_minor: 620_000, cost_minor: 540_000, supplier_id: 'supplier-1' },
        { kind: 'hotel', total_minor: 300_000, cost_minor: 240_000, supplier_id: 'supplier-2' },
      ],
    });
    expect(computeCommission(termOfRule(rule({ basis: 'percent_of_margin', rate_bp: 2000 })), PARTNER, file)).toMatchObject({ basis_minor: 140_000, amount_minor: 28_000 });
    const loss = { ...file, lines: [{ kind: 'flight', total_minor: 500_000, cost_minor: 540_000, supplier_id: null }] };
    expect(computeCommission(termOfRule(rule({ basis: 'percent_of_margin', rate_bp: 2000 })), PARTNER, loss)).toMatchObject({ basis_minor: 0, amount_minor: 0, note: 'Marge négative' });
  });

  it('a supplier’s commission looks at that supplier’s lines only', () => {
    const file = facts({
      kind: 'single_service', departure_id: null, package_cost_minor: 0,
      lines: [
        { kind: 'flight', total_minor: 620_000, cost_minor: 540_000, supplier_id: 'supplier-1' },
        { kind: 'hotel', total_minor: 300_000, cost_minor: 240_000, supplier_id: 'supplier-2' },
      ],
    });
    const receivable = rule({ direction: 'receivable', supplier_id: 'supplier-1', rate_bp: 700 });
    expect(chooseCommission([receivable], SUPPLIER, file)).toMatchObject({ rule_id: receivable.id, basis_minor: 620_000, amount_minor: 43_400 });
    expect(chooseCommission([receivable], { kind: 'supplier', id: 'supplier-2' }, file)).toBeNull();
  });

  it('without a rule a partner falls back to their own default; a user or a partner without default earns nothing', () => {
    expect(partnerDefaultTerm({ default_rate_bp: 500, default_fixed_minor: null })).toMatchObject({ basis: 'percent_of_sale', rate_bp: 500, source: 'partner_default' });
    expect(partnerDefaultTerm({ default_rate_bp: null, default_fixed_minor: 15_000 })).toMatchObject({ basis: 'fixed_per_pax', fixed_minor: 15_000 });
    expect(partnerDefaultTerm({ default_rate_bp: null, default_fixed_minor: null })).toBeNull();

    expect(chooseCommission([], PARTNER, facts(), { default_rate_bp: 500, default_fixed_minor: null })).toMatchObject({ rule_id: null, source: 'partner_default', amount_minor: 177_000 });
    expect(chooseCommission([], PARTNER, facts(), { default_rate_bp: null, default_fixed_minor: null })).toBeNull();
    expect(chooseCommission([], USER, facts(), { default_rate_bp: 500, default_fixed_minor: null })).toBeNull();
    // A rule that applies always wins over the default, even a lower one.
    const low = rule({ rate_bp: 100 });
    expect(chooseCommission([low], PARTNER, facts(), { default_rate_bp: 500, default_fixed_minor: null })).toMatchObject({ rule_id: low.id, source: 'rule', amount_minor: 35_400 });
  });
});
