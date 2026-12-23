// Small pieces the commissions screens share: what a status looks like, how a rule's value and scope read,
// whose a commission is, and how a refusal is put into words.
import { useCallback } from 'react';
import { amountText, enumKey, errorText, formatPercent, isApiError, useI18n, type IconName, type Lang, type Tone, type Translate } from '@voyage/ui';
import { tripTitleIn } from '../../core/tripTitle';
import type { Direction, Entry, EntryStatus, Rule, SettlementStatus } from './data';

export const ENTRY_TONE: Record<EntryStatus, Tone> = { pending: 'warn', earned: 'info', settled: 'ok', cancelled: 'neutral' };
export const ENTRY_ICON: Record<EntryStatus, IconName> = { pending: 'pending', earned: 'commission', settled: 'check-all', cancelled: 'close' };
export const SETTLEMENT_TONE: Record<SettlementStatus, Tone> = { draft: 'warn', paid: 'ok', void: 'neutral' };
export const SETTLEMENT_ICON: Record<SettlementStatus, IconName> = { draft: 'edit', paid: 'check', void: 'block' };
export const DIRECTION_ICON: Record<Direction, IconName> = { payable: 'arrow-up', receivable: 'arrow-down' };

/** Whose commission it is, as one key: an earner is a partner, a seller or a supplier. */
export function earnerKey(entry: Pick<Entry, 'partner_id' | 'user_id' | 'supplier_id'>): { kind: 'partner' | 'user' | 'supplier'; id: string } {
  if (entry.partner_id) return { kind: 'partner', id: entry.partner_id };
  if (entry.user_id) return { kind: 'user', id: entry.user_id };
  return { kind: 'supplier', id: entry.supplier_id as string };
}

/** "5 %" or "150,00 per traveller": what a rule pays, read in the currency of each file. */
export function ruleValue(rule: Pick<Rule, 'basis' | 'rate_bp' | 'fixed_minor'>, t: Translate, lang: Lang): string {
  if (rule.basis === 'percent_of_sale' || rule.basis === 'percent_of_margin') {
    return t(`commissions.value.${rule.basis}`, { rate: formatPercent(rule.rate_bp ?? 0, lang) });
  }
  return t(`commissions.value.${rule.basis}`, { amount: amountText(rule.fixed_minor ?? 0) });
}

/** Who a rule is for, in words. */
export function ruleEarner(rule: Rule, t: Translate): string {
  if (rule.partner_name) return rule.partner_name;
  if (rule.user_name) return t('commissions.rule.seller', { name: rule.user_name });
  if (rule.supplier_name) return rule.supplier_name;
  return t('commissions.rule.any_partner');
}

/** The files a rule looks at, in words. */
export function ruleScope(rule: Rule, t: Translate, lang: Lang): string {
  const parts: string[] = [];
  if (rule.departure_code) parts.push(`${rule.departure_code}${rule.departure_title ? ` · ${tripTitleIn(lang, rule)}` : ''}`);
  if (rule.booking_kind) parts.push(t(enumKey('booking_kind', rule.booking_kind)));
  if (rule.line_kind) parts.push(t('commissions.rule.line_only', { kind: t(enumKey('booking_line_kind', rule.line_kind)) }));
  return parts.length > 0 ? parts.join(' · ') : t('commissions.rule.every_file');
}

function detailsOf(error: { details?: unknown }): Record<string, unknown> {
  return typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
}

export function commissionErrorText(error: unknown, t: Translate): string {
  if (!isApiError(error)) return errorText(error, t);
  const details = detailsOf(error);
  if (error.code === 'not_enough_cash' && typeof details.drawer_minor === 'number') {
    return t('commissions.rule_text.not_enough_cash_amount', { amount: amountText(details.drawer_minor) });
  }
  if (error.code === 'mixed_currencies' && Array.isArray(details.currencies)) {
    return t('commissions.rule_text.mixed_currencies_list', { list: (details.currencies as string[]).join(', ') });
  }
  if (error.code === 'entry_not_settleable' && typeof details.reason === 'string') return t(`commissions.rule_text.entry_not_settleable.${details.reason}`);
  // This module's own wording first: `error.<code>` is shared with the other modules (bad_status, not_enough_cash…).
  const own = `commissions.rule_text.${error.code}`;
  const params = Object.fromEntries(Object.entries(details).filter(([, value]) => typeof value === 'string' || typeof value === 'number')) as Record<string, string | number>;
  const sentence = t(own, params);
  return sentence === own ? errorText(error, t) : sentence;
}

export function useSay(): (error: unknown) => string {
  const { t } = useI18n();
  return useCallback((error: unknown) => commissionErrorText(error, t), [t]);
}
