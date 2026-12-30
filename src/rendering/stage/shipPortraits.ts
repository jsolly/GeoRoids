/**
 * The title's ship card pictures: each hull as it is fitted, lit by the same
 * hero light as the shot behind the menu, painted once by the Canvas 2D hero
 * renderer on a clear ground. `stageKit.worker.ts` runs it off the page's thread.
 */

import { CanvasHangarRenderer } from '../hangar/canvasHangarRenderer';
import { HANGAR_LOOK } from '../hangar/hangarFloor';
import type { HangarModel } from '../hangar/hangarModel';
import { HangarStage } from '../hangar/hangarStage';

/** Twice the card's picture box. */
const PICTURE = { width: 400, height: 236 } as const;

/** `ship` as it is fitted, in three-quarter view, as a PNG. */
export function shipPortrait(ship: HangarModel): Promise<Blob> {
  const canvas = new OffscreenCanvas(PICTURE.width, PICTURE.height);
  // Kept off the GPU: read back from there, the picture would wait behind every frame of the stage.
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('Ship cards need a 2D canvas');
  }
  const stage = new HangarStage(() => true, false);
  stage.elevation = (30 * Math.PI) / 180;
  stage.setModel(ship, 0);
  const renderer = new CanvasHangarRenderer(context, HANGAR_LOOK);
  renderer.setParts(ship.parts, ship.whole);
  renderer.still(stage.frame(0, PICTURE.width, PICTURE.height), 2);
  return canvas.convertToBlob({ type: 'image/png' });
}
