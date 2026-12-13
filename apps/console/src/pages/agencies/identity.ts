// The identifier of an agency ("slug"): its shape on the server, and a first proposal made from the trade name.

/** apps/server/src/modules/console/shared.ts (zSlug) */
export const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

/** "Atlas Horizons Voyages & Hajj" → "atlas-horizons-voyages-hajj". Letters outside a–z (Arabic names) are left for the person to write. */
export function slugFrom(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
}
