export type ClassValue = string | false | null | undefined;

/** Joins the class names that are set: cx('a', open && 'b') → "a b". */
export function cx(...parts: ClassValue[]): string {
  let out = '';
  for (const part of parts) {
    if (part) out = out ? `${out} ${part}` : part;
  }
  return out;
}
