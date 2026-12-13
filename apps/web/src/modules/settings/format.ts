// Small rules the settings forms share with the server (apps/server/src/modules/settings), so most mistakes are caught before a request is sent.

/** What the server accepts as a phone number: digits with the usual separators, at least six characters. */
export function isPhone(text: string): boolean {
  const value = text.trim();
  return /^\+?[\d\s().\-/]{6,}$/.test(value) && value.replace(/\D/g, '').length >= 6;
}

export function isEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text.trim());
}

export function isWebsite(text: string): boolean {
  return /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text.trim());
}

/** '' → null, anything else trimmed: how an optional text field goes to the server. */
export function textOrNull(text: string): string | null {
  const value = text.trim();
  return value === '' ? null : value;
}

/** A whole number typed in a field, or null when the text is not one. */
export function wholeNumber(text: string): number | null {
  const value = text.trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

/** "0,25" or "0.25" (a percentage with at most two decimals) as basis points, or null when the text is not one. */
export function percentToBasisPoints(text: string): number | null {
  const value = text.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

/** 25 → "0,25" in French and Arabic screens, "0.25" in English: the text a percentage field starts with. */
export function basisPointsToPercent(basisPoints: number, lang: string): string {
  const text = String(basisPoints / 100);
  return lang === 'en' ? text : text.replace('.', ',');
}

/** The field problems of a 400 `validation` answer, keyed by the server's field path (its messages are in English). */
export function fieldPathsOf(error: unknown): string[] {
  return Object.keys((error as { fieldErrors?: Record<string, string> } | null | undefined)?.fieldErrors ?? {});
}
