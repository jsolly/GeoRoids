/**
 * The compare cards' small lit render of one module: the same parts, camera
 * and shading as the hangar stage, painted once by the Canvas 2D twin with no
 * floor, so a card shows the hardware it fits without opening another WebGL
 * context per card.
 */

import type { LoadoutSlot, ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { CanvasHangarRenderer } from './canvasHangarRenderer';
import { HANGAR_LOOK } from './hangarFloor';
import { buildModuleModel } from './hangarModel';
import { HangarStage } from './hangarStage';

/** Paint `id` (fitted in `slot` of a `kitId` hull) into `canvas` at its CSS size. */
export function paintModuleThumbnail(
  canvas: HTMLCanvasElement,
  kitId: ShipKitId,
  id: ShipModuleId,
  slot: LoadoutSlot
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Module thumbnails need a 2D canvas');
  }
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  const parts = buildModuleModel(kitId, id, slot);
  const stage = new HangarStage(() => true);
  stage.elevation = (38 * Math.PI) / 180;
  stage.setParts(parts, 0);
  const renderer = new CanvasHangarRenderer(ctx, HANGAR_LOOK);
  renderer.setParts(parts);
  renderer.draw(
    stage.frame(0, width, height),
    Math.min(window.devicePixelRatio || 1, 2),
    1,
    0,
    false
  );
}
