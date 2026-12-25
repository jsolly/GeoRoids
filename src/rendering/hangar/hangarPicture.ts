/**
 * One module or inventory item by itself, for the compare cards: the hangar's own part, camera
 * and light, painted by the Canvas 2D twin on no stage and trimmed to the model, so a card shows
 * the hardware it fits. `hangarPicture.worker.ts` runs it off the main thread.
 */

import type { LoadoutSlot, ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import type { Rgb } from '../scene/shading';
import { CanvasHangarRenderer } from './canvasHangarRenderer';
import { HANGAR_LOOK } from './hangarFloor';
import { buildItemModel, buildModuleModel, type HangarItemModel } from './hangarModel';
import { HangarStage, projectModelPoint } from './hangarStage';
import { HERO_FLOATS } from './hero/heroShape';

/** A module as `slot` of a `kitId` hull wears it, or an inventory item trimmed in `identity`. */
export type PictureSubject =
  | {
      readonly kind: 'module';
      readonly kitId: ShipKitId;
      readonly id: ShipModuleId;
      readonly slot: LoadoutSlot;
    }
  | { readonly kind: 'item'; readonly model: HangarItemModel; readonly identity: Rgb };

/** The most a picture measures, in pixels: the desktop card's own picture on a sharp screen. */
const MOST = { width: 336, height: 264 } as const;
/** Lit pixels per picture pixel each way, scaled down for clean edges. */
const SUPERSAMPLE = 2;
/** Clear pixels round the model, so its smoothed edges are never cut. */
const MARGIN = 2;

/**
 * Trim the picture to its model. The stage frames the circle a model turns in; a still picture
 * has no turn to leave room for.
 */
function trim(stage: HangarStage): { width: number; height: number } {
  const { view, poses } = stage.frame(0, MOST.width, MOST.height);
  const point = { x: 0, y: 0, depth: 0 };
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [index, { vertices }] of stage.parts.entries()) {
    const model = (poses[index] as (typeof poses)[number]).model;
    for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
      const [x, y, z] = [vertices[i], vertices[i + 1], vertices[i + 2]] as [number, number, number];
      if (projectModelPoint(view, model, x, y, z, point)) {
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        top = Math.min(top, point.y);
        bottom = Math.max(bottom, point.y);
      }
    }
  }
  const scale = Math.min(
    (MOST.width - 2 * MARGIN) / (right - left),
    (MOST.height - 2 * MARGIN) / (bottom - top)
  );
  stage.focus = {
    x: MARGIN - scale * left,
    y: MARGIN - scale * top,
    width: MOST.width * scale,
    height: MOST.height * scale,
  };
  return {
    width: Math.ceil(scale * (right - left)) + 2 * MARGIN,
    height: Math.ceil(scale * (bottom - top)) + 2 * MARGIN,
  };
}

export function paintPicture(subject: PictureSubject): ImageBitmap {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Module pictures need a 2D canvas');
  }
  const model =
    subject.kind === 'module'
      ? buildModuleModel(subject.kitId, subject.id, subject.slot)
      : buildItemModel(subject.model);
  const identity = subject.kind === 'module' ? HANGAR_LOOK.identity : subject.identity;
  const stage = new HangarStage(() => true, false);
  stage.elevation = (34 * Math.PI) / 180;
  stage.setModel(model, 0);
  const { width, height } = trim(stage);
  const renderer = new CanvasHangarRenderer(ctx, { ...HANGAR_LOOK, identity });
  renderer.setParts(model.parts, model.whole);
  renderer.still(stage.frame(0, width, height), SUPERSAMPLE);
  return canvas.transferToImageBitmap();
}
