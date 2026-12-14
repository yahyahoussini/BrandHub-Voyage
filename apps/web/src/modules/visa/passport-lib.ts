// What the passport screens share: which movements a selection allows (the server's own rules, read ahead so that only
// what can work is offered), how a holder looks, and what each movement asks for.
import type { PassportAction } from '@voyage/shared';
import type { IconName, Tone } from '@voyage/ui';
import type { PassportHolder } from './data';

/** The agency must hold the passport to do these (NEEDS_CUSTODY in passports.ts). */
const NEEDS_CUSTODY: readonly PassportAction[] = ['stored', 'sent_to_partner', 'handed_to_guide', 'returned_to_customer'];
/** What whoever serves the customer may record without the visa desk's right (COUNTER_ACTIONS in passports.ts). */
export const COUNTER_ACTIONS: readonly PassportAction[] = ['received_from_customer', 'returned_to_customer'];
/** Who has it must be written (NEEDS_COUNTERPARTY in passports.ts). */
export const NEEDS_COUNTERPARTY: readonly PassportAction[] = ['sent_to_partner', 'handed_to_guide'];
/** The movements that say where the passport now lies in the agency. */
export const TAKES_PLACE: readonly PassportAction[] = ['received_from_customer', 'returned_from_partner', 'stored'];
/** Movements between two parties: a slip is signed. Changing shelf and a loss have none. */
export const HAS_SLIP: readonly PassportAction[] = ['received_from_customer', 'returned_from_partner', 'sent_to_partner', 'handed_to_guide', 'returned_to_customer'];

/** In the order the desk meets them. */
const ORDER: readonly PassportAction[] = ['received_from_customer', 'returned_from_partner', 'stored', 'sent_to_partner', 'handed_to_guide', 'returned_to_customer', 'lost'];

function fits(action: PassportAction, holder: PassportHolder): boolean {
  if (NEEDS_CUSTODY.includes(action)) return holder === 'agency';
  // The server takes a passport in from anywhere but the agency; the screen offers the movement that tells the true story.
  if (action === 'received_from_customer') return holder === 'none' || holder === 'customer' || holder === 'lost';
  if (action === 'returned_from_partner') return holder === 'partner' || holder === 'guide' || holder === 'lost';
  return holder !== 'lost';
}

/** The movements every selected passport can make, for what the user may record. */
export function sharedActions(holders: readonly PassportHolder[], rights: { visa: boolean; counter: boolean }): PassportAction[] {
  if (holders.length === 0) return [];
  return ORDER.filter((action) => (rights.visa || (rights.counter && COUNTER_ACTIONS.includes(action))) && holders.every((holder) => fits(action, holder)));
}

export const HOLDER_TONE: Record<PassportHolder, Tone> = { agency: 'ok', partner: 'info', guide: 'info', customer: 'neutral', lost: 'danger', none: 'neutral' };
export const HOLDER_ICON: Record<PassportHolder, IconName> = { agency: 'agency', partner: 'partner', guide: 'user-check', customer: 'user', lost: 'warning', none: 'dot' };
export const ACTION_ICON: Record<PassportAction, IconName> = {
  received_from_customer: 'download',
  returned_from_partner: 'undo',
  stored: 'archive',
  sent_to_partner: 'send',
  handed_to_guide: 'user-check',
  returned_to_customer: 'user',
  lost: 'warning',
};

export function personName(person: { first_name: string | null; last_name: string | null }): string {
  return [person.last_name, person.first_name].filter(Boolean).join(' ') || '—';
}

export function personNameAr(person: { first_name_ar: string | null; last_name_ar: string | null }): string | null {
  const name = [person.first_name_ar, person.last_name_ar].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

/** The address of a hand-over's slip. */
export function slipPath(batchId: string): string {
  return `/print/passport-slip?batch=${batchId}`;
}
