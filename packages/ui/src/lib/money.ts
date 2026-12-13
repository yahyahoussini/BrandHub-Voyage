// Text ⇄ minor units for MoneyInput. The written form is the product's one: "1 250,00" (see formatMoney in @voyage/shared).
import { parseMoney } from '@voyage/shared';

/** 125000 → "1 250,00". Empty text for no amount. */
export function amountText(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) return '';
  const abs = Math.abs(Math.round(minor));
  const units = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${minor < 0 ? '-' : ''}${units},${String(abs % 100).padStart(2, '0')}`;
}

export type ParsedAmount = { ok: true; minor: number | null } | { ok: false };

/**
 * What a person typed → minor units. Accepts "1 250,00", "1250.5", "1250", a typographic minus, any kind of space,
 * and the digits and decimal mark of an Arabic keyboard ("١٢٥٠٫٥٠").
 * Empty text is "no amount" (null), which is valid; anything else that is not an amount is not ok.
 */
export function parseAmount(text: string, allowNegative = false): ParsedAmount {
  const cleaned = text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, ',')
    .replace(/[\s\u00a0\u202f\u066c]/g, '')
    .replace(/\u2212/g, '-');
  if (cleaned === '') return { ok: true, minor: null };
  const minor = parseMoney(cleaned);
  if (minor === null || (!allowNegative && minor < 0)) return { ok: false };
  return { ok: true, minor };
}
