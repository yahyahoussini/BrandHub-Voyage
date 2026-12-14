// The only place the identity photo and the passport photo touch the browser's image machinery: decoding a picked file,
// drawing a crop on a canvas, reading its pixels, and writing the JPEG that is saved. Kept thin and free of rules
// (photo-lib.ts and strip-photo.ts have them), so the screens are tested with this file replaced.
import type { CropBox, PhotoFormat } from './photo-lib';

export interface LoadedImage {
  width: number;
  height: number;
  /** An address the page can show the picture from, until release(). */
  url: string;
  source: CanvasImageSource;
  release: () => void;
}

/** Decodes a picked picture, turned the way the camera held it. Rejects when the file is not a picture. */
export async function loadImage(file: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(file);
  try {
    const element = new Image();
    element.decoding = 'async';
    element.src = url;
    await element.decode();
    if (element.naturalWidth === 0 || element.naturalHeight === 0) throw new Error('empty image');
    return { width: element.naturalWidth, height: element.naturalHeight, url, source: element, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function draw(image: LoadedImage, box: CropBox, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas');
  // A picture with transparent parts is laid on white, as it will be printed.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image.source, box.x, box.y, box.width, box.height, 0, 0, width, height);
  return canvas;
}

/** The RGBA bytes of a crop drawn small: enough to judge its background. */
export function cropPixels(image: LoadedImage, box: CropBox, width: number, height: number): Uint8ClampedArray {
  const context = draw(image, box, width, height).getContext('2d');
  if (!context) throw new Error('no canvas');
  return context.getImageData(0, 0, width, height).data;
}

/** The whole picture's RGBA bytes, drawn no wider than maxWidth: what the passport strip reader works on. */
export function picturePixels(image: LoadedImage, maxWidth: number): { width: number; height: number; data: Uint8ClampedArray } {
  const scale = Math.min(1, maxWidth / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const context = draw(image, { x: 0, y: 0, width: image.width, height: image.height }, width, height).getContext('2d');
  if (!context) throw new Error('no canvas');
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no image'))), 'image/jpeg', quality));
}

/** The crop at the format's size, as the JPEG that is saved; lighter when the format sets a weight limit. */
export async function renderCrop(image: LoadedImage, box: CropBox, format: PhotoFormat): Promise<Blob> {
  const canvas = draw(image, box, format.width, format.height);
  let quality = 0.92;
  let blob = await toJpeg(canvas, quality);
  while (format.maxBytes !== undefined && blob.size > format.maxBytes && quality > 0.4) {
    quality -= 0.1;
    blob = await toJpeg(canvas, quality);
  }
  return blob;
}

/** An address the page can show a downloaded file from, until releaseUrl(). */
export function blobUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

export function releaseUrl(url: string): void {
  URL.revokeObjectURL(url);
}
