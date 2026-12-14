// The identity photo, in numbers only: the formats agencies are asked for, which part of a picture a crop keeps, and
// whether the background of a cropped photo is white. No browser object here, so every rule is tested as it is.

export type PhotoFormatId = 'id_35x45' | 'sa_evisa' | 'square_51';

export interface PhotoFormat {
  id: PhotoFormatId;
  /** The saved picture, in pixels. */
  width: number;
  height: number;
  /** The heaviest file the destination accepts, when it sets a limit. */
  maxBytes?: number;
}

/**
 * 35 × 45 mm is the Schengen format (and the usual identity photo), saved at 600 dots per inch. The Saudi electronic
 * visa form asks for 200 × 200 pixels and 100 KB at most. 51 × 51 mm (2 × 2 inches) is the square paper format.
 * Looked up on 2026-12-14; an Umrah visa follows what the partner or Nusuk asks for at the time.
 */
export const PHOTO_FORMATS: readonly PhotoFormat[] = [
  { id: 'id_35x45', width: 826, height: 1062 },
  { id: 'sa_evisa', width: 200, height: 200, maxBytes: 100_000 },
  { id: 'square_51', width: 1200, height: 1200 },
];

export function photoFormat(id: PhotoFormatId): PhotoFormat {
  return PHOTO_FORMATS.find((format) => format.id === id) ?? (PHOTO_FORMATS[0] as PhotoFormat);
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 4;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * The part of the picture a crop keeps. At zoom 1 it is the largest frame of the format's shape the picture holds;
 * a higher zoom keeps a smaller part. `cx` and `cy` (0 to 1) slide the frame across what is left, 0.5 being the middle.
 * The frame never leaves the picture: nothing is ever invented around a face.
 */
export function cropBox(imageWidth: number, imageHeight: number, format: PhotoFormat, zoom: number, cx: number, cy: number): CropBox {
  const shape = format.width / format.height;
  const z = clamp(zoom, 1, MAX_ZOOM);
  let width = imageWidth;
  let height = imageWidth / shape;
  if (height > imageHeight) {
    height = imageHeight;
    width = imageHeight * shape;
  }
  width /= z;
  height /= z;
  return {
    x: (imageWidth - width) * clamp(cx, 0, 1),
    y: (imageHeight - height) * clamp(cy, 0, 1),
    width,
    height,
  };
}

/** A crop stretched to more than twice its size prints blurred. */
export function isTooSmall(box: CropBox, format: PhotoFormat): boolean {
  return box.width * 2 < format.width;
}

/** White enough for a consulate: bright, and with no colour of its own. */
function isWhite(red: number, green: number, blue: number): boolean {
  const low = Math.min(red, green, blue);
  const high = Math.max(red, green, blue);
  return low >= 185 && high - low <= 40;
}

/**
 * The share of white among the pixels where an identity photo shows its background: the two upper corners, beside and
 * above the head. `pixels` is a picture's RGBA bytes, row by row.
 */
export function backgroundShare(pixels: ArrayLike<number>, width: number, height: number): number {
  const cornerWidth = Math.max(1, Math.round(width * 0.14));
  const cornerHeight = Math.max(1, Math.round(height * 0.22));
  let seen = 0;
  let white = 0;
  for (let y = 0; y < cornerHeight; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= cornerWidth && x < width - cornerWidth) continue;
      const at = (y * width + x) * 4;
      seen += 1;
      if (isWhite(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0)) white += 1;
    }
  }
  return seen === 0 ? 0 : white / seen;
}

/** Nine pixels in ten of the background are white: a shadow in a corner passes, a coloured wall does not. */
export function hasWhiteBackground(pixels: ArrayLike<number>, width: number, height: number): boolean {
  return backgroundShare(pixels, width, height) >= 0.9;
}
