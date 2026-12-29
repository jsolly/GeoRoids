/** The film the fireballs are played from (`fireballs.ts`): fetched once, unpacked for the renderer that plays it. */

import { FIREBALL_SHEET } from './fireballs';

// A URL, not an import: the Wiki's media generator loads this module in Node, which cannot import a picture.
const SHEET_URL = new URL('./fireballs/fireballs.webp', import.meta.url);

/** A download slower than this is given up: a game starts without its fireballs sooner than never. */
const LOAD_MS = 12_000;

export async function fetchFireballs(): Promise<Blob> {
  const response = await fetch(SHEET_URL, { signal: AbortSignal.timeout(LOAD_MS) });
  if (!response.ok) {
    throw new Error(`Fireballs failed to load (HTTP ${response.status})`);
  }
  return response.blob();
}

/** Unpacked it is a hundred times the size of its file (35 MB), so nobody keeps it who need not. */
export async function unpackFireballs(file: Blob): Promise<ImageBitmap> {
  const sheet = await createImageBitmap(file, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  if (sheet.width !== FIREBALL_SHEET.width || sheet.height !== FIREBALL_SHEET.height) {
    throw new Error(`Fireball sheet is ${sheet.width}x${sheet.height}, not the size of its layout`);
  }
  return sheet;
}
