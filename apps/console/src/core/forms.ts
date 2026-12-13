// The checks the forms make before asking the server (which checks again): the same limits as its request schemas.

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** apps/server/src/core/security.ts */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const NAME_MIN = 2;
export const NAME_MAX = 120;
export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** What the person typed as an authenticator code, reduced to its digits ("123 456" → "123456"). */
export function codeDigits(text: string): string {
  return text.replace(/\D/g, '').slice(0, 6);
}

export function isSixDigits(text: string): boolean {
  return /^\d{6}$/.test(text);
}

/** '' → null, for the optional text fields the server stores as NULL. */
export function orNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

/** Puts text on the clipboard. False when the browser refuses (no permission, no secure context). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the older way.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch {
    return false;
  }
}
