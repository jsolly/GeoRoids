/**
 * The title's ship card pictures: each hull as it is fitted, lit by the same
 * hero light as the shot behind the menu, painted once by the Canvas 2D hero
 * renderer on a clear ground.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { CanvasHangarRenderer } from '../hangar/canvasHangarRenderer';
import { HANGAR_LOOK } from '../hangar/hangarFloor';
import { buildHangarModel } from '../hangar/hangarModel';
import { HangarStage } from '../hangar/hangarStage';

/** Twice the card's picture box. */
const PICTURE = { width: 400, height: 236 } as const;

/** `kit` with `loadout` mounted, in three-quarter view, as an image URL; null without a 2D canvas. */
export function shipPortrait(kit: ShipKitId, loadout: ShipLoadout): string | null {
  // Kept off the GPU: read back from there, the picture would wait behind every frame of the stage.
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) {
    return null;
  }
  const model = buildHangarModel(kit, loadout, null);
  const stage = new HangarStage(() => true, false);
  stage.elevation = (30 * Math.PI) / 180;
  stage.setModel(model, 0);
  const renderer = new CanvasHangarRenderer(context, HANGAR_LOOK);
  renderer.setParts(model.parts, model.whole);
  renderer.still(stage.frame(0, PICTURE.width, PICTURE.height), 1, 2);
  const url = context.canvas.toDataURL('image/png');
  context.canvas.width = 0;
  return url;
}
