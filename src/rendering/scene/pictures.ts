/**
 * The pictures the world is drawn with: fetched once, unpacked for the renderer that draws with
 * them. A game never waits for one, and one is never given up: whatever needs it is drawn without
 * it until it lands, a slow download is left to finish, and one that fails is logged and tried again.
 */

import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';
import { logger } from '../../utils/Logger';

/** The wait after the first failed try, twice as long after each one that follows, up to the most. */
const RETRY_MS = 1000;
const RETRY_MOST_MS = 30_000;

export interface Picture {
  /** What the log calls it. */
  readonly name: string;
  readonly url: URL;
  readonly width: number;
  readonly height: number;
}

async function once(picture: Picture, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(picture.url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.blob();
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** The picture's file, however many tries it takes; null once `signal` calls it off. */
export async function fetchPicture(picture: Picture, signal: AbortSignal): Promise<Blob | null> {
  for (let wait = RETRY_MS; !signal.aborted; wait = Math.min(RETRY_MOST_MS, wait * 2)) {
    try {
      return await once(picture, signal);
    } catch (error) {
      if (signal.aborted) {
        break;
      }
      logger.error(
        'RENDER',
        `${picture.name} failed to download; trying again in ${wait / 1000} s`,
        boundedDiagnosticError(error, 'Unknown download failure')
      );
      await pause(wait, signal);
    }
  }
  return null;
}

/** Unpacked, a picture is up to a hundred times the size of its file, so nobody keeps it who need not. */
export async function unpackPicture(picture: Picture, file: Blob): Promise<ImageBitmap> {
  const bitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  if (bitmap.width !== picture.width || bitmap.height !== picture.height) {
    throw new Error(
      `${picture.name} is ${bitmap.width}x${bitmap.height}, not ${picture.width}x${picture.height}`
    );
  }
  return bitmap;
}
