/**
 * The compare cards' render of one module or inventory item: the hangar's own part, camera and
 * light, painted once by the Canvas 2D twin on no stage, so a card shows the
 * hardware it fits without opening another WebGL context. Pictures are kept,
 * so reopening a slot costs nothing.
 */

import type { LoadoutSlot, ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import type { Rgb } from '../scene/shading';
import { CanvasHangarRenderer } from './canvasHangarRenderer';
import { HANGAR_LOOK } from './hangarFloor';
import {
  buildItemModel,
  buildModuleModel,
  type HangarItemModel,
  type HangarModel,
} from './hangarModel';
import { HangarStage, projectModelPoint } from './hangarStage';
import { HERO_FLOATS } from './hero/heroShape';

/** Lit pixels per canvas pixel each way, scaled down for clean edges. */
const SUPERSAMPLE = 2;
/** The share of a card its model fills. */
const CARD_FILL = 0.92;

const pictures = new Map<string, HTMLCanvasElement>();

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Module thumbnails need a 2D canvas');
  }
  return ctx;
}

/**
 * Fit the model to its card. The stage frames the circle a model turns in; a
 * still card has no turn to leave room for, so its model fills it instead.
 */
function closeUp(stage: HangarStage, width: number, height: number): void {
  const { view, poses } = stage.frame(0, width, height);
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
  const scale = CARD_FILL * Math.min(width / (right - left), height / (bottom - top));
  stage.focus = {
    x: width / 2 - (scale * (left + right)) / 2,
    y: height / 2 - (scale * (top + bottom)) / 2,
    width: width * scale,
    height: height * scale,
  };
}

interface Request {
  readonly canvas: HTMLCanvasElement;
  readonly key: string;
  readonly model: () => HangarModel;
  readonly identity: Rgb;
}

const waiting: Request[] = [];

function paint({ canvas, key, model, identity }: Request): void {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const id = `${key}:${width}x${height}@${dpr}`;
  let picture = pictures.get(id);
  if (!picture) {
    picture = document.createElement('canvas');
    const built = model();
    const stage = new HangarStage(() => true, false);
    stage.elevation = (34 * Math.PI) / 180;
    stage.setModel(built, 0);
    closeUp(stage, width, height);
    const renderer = new CanvasHangarRenderer(context(picture), { ...HANGAR_LOOK, identity });
    renderer.setParts(built.parts, built.whole);
    renderer.still(stage.frame(0, width, height), dpr, SUPERSAMPLE);
    pictures.set(id, picture);
  }
  canvas.width = picture.width;
  canvas.height = picture.height;
  context(canvas).drawImage(picture, 0, 0);
}

/** Paint the next card still on the page, one a frame, so opening a list never stalls the stage. */
function paintNext(): void {
  let next = waiting.shift();
  while (next && !next.canvas.isConnected) {
    next = waiting.shift();
  }
  if (next) {
    paint(next);
  }
  if (waiting.length > 0) {
    requestAnimationFrame(paintNext);
  }
}

function request(next: Request): void {
  waiting.push(next);
  if (waiting.length === 1) {
    requestAnimationFrame(paintNext);
  }
}

/** Paint `id` (fitted in `slot` of a `kitId` hull) into `canvas` at its CSS size. */
export function paintModuleThumbnail(
  canvas: HTMLCanvasElement,
  kitId: ShipKitId,
  id: ShipModuleId,
  slot: LoadoutSlot
): void {
  request({
    canvas,
    key: `${kitId}:${id}`,
    model: () => buildModuleModel(kitId, id, slot),
    identity: HANGAR_LOOK.identity,
  });
}

/** Paint an inventory item into `canvas` at its CSS size, trimmed in `identity`. */
export function paintItemThumbnail(
  canvas: HTMLCanvasElement,
  model: HangarItemModel,
  identity: Rgb
): void {
  request({ canvas, key: model, model: () => buildItemModel(model), identity });
}
