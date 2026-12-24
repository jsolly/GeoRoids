/**
 * Crew hulls on the Canvas 2D twin: the same baked pictures under the same light as the WebGL2
 * tiles (`HullLight`), worked out on the CPU. Lighting one takes some milliseconds, so each
 * ship keeps the picture it was last lit into and turns it with the hull; a frame lights every
 * ship that has none yet, and one more whose light has moved on.
 */

import type { SceneCanvasContext } from './canvasStyle';
import type { HullRow, SceneFrame } from './sceneFrame';
import { KEY_LIGHT, type Rgb, SHADOW_DIRECTION, tonemapShoulder } from './shading';
import { HULL_MAP, HULL_REACH } from './shipBake';
import type { ShipHull } from './shipHulls';
import { HullLight, SHIP_LIGHT } from './shipLight';

/** The largest picture a hull is lit into, in pixels a side. */
const LARGEST = 144;
/** Pixels a side of a hull's soft shadow. */
const SHADOW_SIDE = 64;
const SHADOW = { offset: 0.14, alpha: 0.62 } as const;
/** Pieces a side a deploying hull's picture is cut into. */
const PIECES = 8;

interface LitHull {
  readonly picture: HTMLCanvasElement;
  /** What it was lit for, coarsely; another string means the light has moved on. */
  state: string;
  angle: number;
}

const color: Rgb = [0, 0, 0];

/** How a hull stands and burns, in steps small enough that crossing one barely shows. */
function stateOf(row: HullRow, frame: SceneFrame, side: number): string {
  return [
    side,
    row.hull.fit.kitId,
    Math.round(row.angle * 7),
    Math.round(row.bank * 12),
    Math.round(row.engine * 4),
    Math.round(row.muzzle * 3),
    Math.round(row.flash * 3),
    Math.round(row.damage * 8),
    Math.ceil(row.cargo * 9),
    Math.round(row.cargoLamp * 3),
    Math.round(row.glow * 3),
    row.mark,
    row.identity.join(),
    frame.burstLightCount > 0 ? frame.time : 0,
  ].join('|');
}

export class CanvasHulls {
  private readonly lights = new WeakMap<ShipHull, HullLight>();
  private readonly shadows = new WeakMap<ShipHull, HTMLCanvasElement>();
  private readonly lit = new WeakMap<HullRow, LitHull>();

  constructor(private readonly createCanvas: () => HTMLCanvasElement) {}

  paintShadows(ctx: SceneCanvasContext, frame: SceneFrame): void {
    for (const row of frame.hulls) {
      const half = HULL_REACH * row.scale;
      ctx.save();
      ctx.globalAlpha = SHADOW.alpha * Math.max(0, 1 - row.spread) * row.alpha;
      ctx.translate(
        row.x + SHADOW_DIRECTION[0] * SHADOW.offset * row.scale,
        row.y + SHADOW_DIRECTION[1] * SHADOW.offset * row.scale
      );
      ctx.rotate(row.angle);
      ctx.drawImage(this.shadowOf(row.hull), -half, -half, 2 * half, 2 * half);
      ctx.restore();
    }
  }

  paint(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    let relit = false;
    // The first hull is on top, so it is painted last; it is also the first to be lit anew.
    const pictures = frame.hulls.map((row) => {
      const side = Math.min(LARGEST, 2 * Math.ceil((HULL_REACH * row.scale) / pixel));
      const state = stateOf(row, frame, side);
      let lit = this.lit.get(row);
      if (!lit) {
        lit = { picture: this.createCanvas(), state: '', angle: 0 };
        this.lit.set(row, lit);
        this.light(lit, frame, row, side, state);
      } else if (lit.state !== state && !relit) {
        relit = true;
        this.light(lit, frame, row, side, state);
      }
      return lit;
    });
    for (let i = pictures.length - 1; i >= 0; i--) {
      const row = frame.hulls[i] as HullRow;
      const { picture, angle } = pictures[i] as LitHull;
      const half = HULL_REACH * row.scale;
      ctx.save();
      ctx.translate(row.x, row.y);
      ctx.rotate(row.angle - angle);
      ctx.globalAlpha = row.alpha;
      if (row.spread > 0) {
        this.paintPieces(ctx, picture, half, row.spread * row.scale);
      } else {
        ctx.drawImage(picture, -half, -half, 2 * half, 2 * half);
      }
      ctx.restore();
    }
  }

  /** A deploying hull: its picture cut into squares, each still `out` world units from its place. */
  private paintPieces(
    ctx: SceneCanvasContext,
    picture: HTMLCanvasElement,
    half: number,
    out: number
  ): void {
    const cut = picture.width / PIECES;
    const size = (2 * half) / PIECES;
    for (let row = 0; row < PIECES; row++) {
      for (let column = 0; column < PIECES; column++) {
        const x = -half + column * size;
        const y = -half + row * size;
        const far = Math.hypot(x + size / 2, y + size / 2);
        ctx.drawImage(
          picture,
          column * cut,
          row * cut,
          cut,
          cut,
          x + ((x + size / 2) / far) * out,
          y + ((y + size / 2) / far) * out,
          size,
          size
        );
      }
    }
  }

  /** Light a hull into its picture, a square of `HULL_REACH` model units each way. */
  private light(lit: LitHull, frame: SceneFrame, row: HullRow, side: number, state: string): void {
    lit.state = state;
    lit.angle = row.angle;
    lit.picture.width = side;
    lit.picture.height = side;
    const ctx = lit.picture.getContext('2d');
    if (!ctx || side === 0) {
      return;
    }
    let light = this.lights.get(row.hull);
    if (!light) {
      light = new HullLight(row.hull.bake);
      this.lights.set(row.hull, light);
    }
    const unit = (2 * HULL_REACH) / side;
    light.pose(frame, row, unit);
    const [cos, sin] = [Math.cos(row.angle), Math.sin(row.angle)];
    const image = ctx.createImageData(side, side);
    const cover = new Float32Array(side * side);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const wx = (x + 0.5) * unit - HULL_REACH;
        const wy = (y + 0.5) * unit - HULL_REACH;
        const o = y * side + x;
        const share = light.at(cos * wx + sin * wy, cos * wy - sin * wx, color);
        cover[o] = share;
        for (const c of [0, 1, 2] as const) {
          image.data[o * 4 + c] = tonemapShoulder(color[c]) * 255;
        }
        image.data[o * 4 + 3] = share * 255;
      }
    }
    // The one rim: cold light along the outline that faces away from the key.
    const stepX = Math.round(-KEY_LIGHT[0] * 1.4);
    const stepY = Math.round(-KEY_LIGHT[1] * 1.4);
    for (let y = 1; y < side - 1; y++) {
      for (let x = 1; x < side - 1; x++) {
        const o = y * side + x;
        const open = 1 - (cover[o + stepY * side + stepX] as number);
        if (open > 0 && (cover[o] as number) > 0) {
          for (const c of [0, 1, 2] as const) {
            image.data[o * 4 + c] =
              (image.data[o * 4 + c] as number) +
              SHIP_LIGHT.rim[c] * SHIP_LIGHT.rimGain * open * 255;
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  /** The hull's coverage in black, small enough that stretching it back makes it soft. */
  private shadowOf(hull: ShipHull): HTMLCanvasElement {
    let picture = this.shadows.get(hull);
    if (!picture) {
      picture = this.createCanvas();
      picture.width = SHADOW_SIDE;
      picture.height = SHADOW_SIDE;
      const ctx = picture.getContext('2d');
      if (ctx) {
        const image = ctx.createImageData(SHADOW_SIDE, SHADOW_SIDE);
        const step = HULL_MAP / SHADOW_SIDE;
        for (let y = 0; y < SHADOW_SIDE; y++) {
          for (let x = 0; x < SHADOW_SIDE; x++) {
            let sum = 0;
            for (let i = 0; i < step * step; i++) {
              const row = y * step + Math.floor(i / step);
              sum += hull.bake.paint[(row * HULL_MAP + x * step + (i % step)) * 4 + 3] as number;
            }
            image.data[(y * SHADOW_SIDE + x) * 4 + 3] = sum / (step * step);
          }
        }
        ctx.putImageData(image, 0, 0);
      }
      this.shadows.set(hull, picture);
    }
    return picture;
  }
}
