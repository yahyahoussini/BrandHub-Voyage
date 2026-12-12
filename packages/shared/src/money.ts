// Money is always an integer number of minor units (centimes). Never a float.

const CURRENCY_LABEL: Record<string, string> = { MAD: 'DH', SAR: 'SAR', EUR: '€', USD: '$', TRY: 'TL', AED: 'AED' };

/** 125000 -> "1 250,00 DH" (fr/ar style used across the product). */
export function formatMoney(minor: number | null | undefined, currency = 'MAD', opts: { decimals?: boolean } = {}): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) return '—';
  const negative = minor < 0;
  const abs = Math.abs(Math.round(minor));
  const units = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const showDecimals = opts.decimals ?? true;
  const body = showDecimals ? `${grouped},${String(cents).padStart(2, '0')}` : grouped;
  return `${negative ? '−' : ''}${body} ${CURRENCY_LABEL[currency] ?? currency}`;
}

/** "1 250,50" or "1250.5" -> 125050. Returns null when the text is not an amount. */
export function parseMoney(text: string): number | null {
  const cleaned = text.replace(/[\s ]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cleaned.startsWith('-') ? -minor : minor;
}

export function toMinor(units: number): number {
  return Math.round(units * 100);
}

/** Share of an amount in basis points (1 % = 100 bp), rounded half up to the centime. */
export function percentOf(minor: number, basisPoints: number): number {
  return Math.round((minor * basisPoints) / 10000);
}

/** Convert a foreign minor amount to MAD minor units with a rate "1 unit = rate MAD". */
export function toMad(minor: number, rateToMad: number): number {
  return Math.round(minor * rateToMad);
}

/** Split a total into n parts that sum exactly to the total (the first parts carry the remainder). */
export function splitEvenly(totalMinor: number, parts: number): number[] {
  if (parts <= 0) return [];
  const base = Math.floor(totalMinor / parts);
  const remainder = totalMinor - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < remainder ? 1 : 0));
}
