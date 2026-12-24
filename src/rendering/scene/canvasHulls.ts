/**
 * Crew hulls on the Canvas 2D twin: the same baked pictures under the same light as the WebGL2
 * tiles (`HullLight`), worked out on the CPU. Lighting one takes some milliseconds, so each
 * ship keeps the picture it was last lit into and turns it with the hull; a frame lights every
 * ship that has none yet, and one more whose light has moved on.
 */

import type { SceneCanvasContext } from './canvasStyle';
import { type HullRow, overlaps, type SceneFrame } from './sceneFrame';
import { type Rgb, SHADOW_DIRECTION, tonemapShoulder } from './shading';
import type { ShipHull } from './shipHulls';
import { HullLight } from './shipLight';
import { HULL_MAP, HULL_REACH } from './shipPictures';
import { poolDepth, poolStrength, SHIP_POOL } from './shipPool';

/** The largest picture a hull is lit into, in pixels a side. */
const LARGEST = 144;
/** Pixels a side of a hull's soft shadow. */
const SHADOW_SIDE = 64;
/** How it falls from a level hull, model units, its strength, and how far a full bank slides it. */
const SHADOW = { offset: 0.14, alpha: 0.62, bankSlide: 0.4 } as const;
/** The dark gap drawn round a hull that flies over another: how far out, model units, its strength. */
const GAP = { width: 0.1, alpha: 0.9 } as const;
/** Pixels across the shade round a ship; it is smooth enough to be stretched from few. */
const POOL_SIDE = 40;
/** Pieces a side a deploying hull's picture is cut into. */
const PIECES = 8;

interface LitHull {
  readonly picture: HTMLCanvasElement;
  /** What it was lit for, coarsely; another string means the light has moved on. */
  state: string;
  angle: number;
  /** Model units from its middle to its farthest drawn pixel, as it was rolled then. */
  reach: number;
}

const color: Rgb = [0, 0, 0];

/** How a hull stands and burns, in steps small enough that crossing one barely shows. */
function stateOf(row: HullRow, frame: SceneFrame, side: number): string {
  return [
    side,
    row.hull.fit.kitId,
    Math.round(row.angle * 7),
    Math.round(row.bank * 12),
    Math.round(row.sway * 40),
    Math.round(row.engine * 4),
    Math.round(row.muzzle * 3),
    Math.round(row.heat * 3),
    Math.round(row.flash * 3),
    Math.round(row.damage * 8),
    Math.round(row.wound * 4),
    Math.ceil(row.cargo * 9),
    Math.round(row.cargoLamp * 3),
    Math.round(row.glow * 3),
    Math.round(row.beacon * 2),
    row.mark,
    row.identity.join(),
    frame.burstLightCount > 0 ? frame.time : 0,
  ].join('|');
}

export class CanvasHulls {
  private readonly lights = new WeakMap<ShipHull, HullLight>();
  private readonly shadows = new WeakMap<ShipHull, HTMLCanvasElement>();
  private readonly gaps = new WeakMap<ShipHull, HTMLCanvasElement>();
  private readonly lit = new WeakMap<HullRow, LitHull>();

  private poolPicture: HTMLCanvasElement | null = null;

  constructor(private readonly createCanvas: () => HTMLCanvasElement) {}

  /** Take the painted floor down round every ship: the deepest of the shades that reach a pixel. */
  paintPools(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const pools = frame.hulls;
    if (pools.length === 0) {
      return;
    }
    const { view } = frame;
    const half = { x: view.width / (2 * view.zoom), y: view.height / (2 * view.zoom) };
    const edge = (axis: 'x' | 'y', way: 1 | -1) => {
      const middle = axis === 'x' ? view.centerX : view.centerY;
      const far = pools.map((row) => way * row[axis] + SHIP_POOL.reach * row.radius);
      return way * Math.min(Math.max(...far), way * middle + half[axis]);
    };
    const [x0, y0, x1, y1] = [edge('x', -1), edge('y', -1), edge('x', 1), edge('y', 1)];
    const cell = (2 * SHIP_POOL.reach * Math.min(...pools.map((row) => row.radius))) / POOL_SIDE;
    const width = Math.ceil((x1 - x0) / cell) + 1;
    const height = Math.ceil((y1 - y0) / cell) + 1;
    if (width < 2 || height < 2) {
      return;
    }
    const picture = this.poolPicture ?? this.createCanvas();
    this.poolPicture = picture;
    picture.width = width;
    picture.height = height;
    const shade = picture.getContext('2d');
    if (!shade) {
      return;
    }
    const image = shade.createImageData(width, height);
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        let depth = 0;
        for (const ship of pools) {
          const far = Math.hypot(x0 + column * cell - ship.x, y0 + row * cell - ship.y);
          depth = Math.max(depth, poolDepth(far, ship.radius, poolStrength(ship)));
        }
        const o = (row * width + column) * 4;
        for (const c of [0, 1, 2] as const) {
          image.data[o + c] = SHIP_POOL.grey[c] * 255;
        }
        image.data[o + 3] = depth * 255;
      }
    }
    shade.putImageData(image, 0, 0);
    ctx.drawImage(picture, x0 - cell / 2, y0 - cell / 2, width * cell, height * cell);
  }

  paintShadows(ctx: SceneCanvasContext, frame: SceneFrame): void {
    for (const row of frame.hulls) {
      const { offset, alpha, bankSlide } = SHADOW;
      const slide = Math.sin(row.bank) * bankSlide;
      this.paintSilhouette(
        ctx,
        row,
        this.shadowOf(row.hull),
        alpha,
        SHADOW_DIRECTION[0] * offset - Math.sin(row.angle) * slide,
        SHADOW_DIRECTION[1] * offset + Math.cos(row.angle) * slide
      );
    }
  }

  /** Lay a hull's dark silhouette (dx, dy) model units from it, narrowed by its roll. */
  private paintSilhouette(
    ctx: SceneCanvasContext,
    row: HullRow,
    picture: HTMLCanvasElement,
    alpha: number,
    dx: number,
    dy: number
  ): void {
    const half = HULL_REACH * row.scale;
    const across = half * Math.cos(row.bank);
    ctx.save();
    ctx.globalAlpha = alpha * Math.max(0, 1 - row.spread);
    ctx.translate(row.x + dx * row.scale, row.y + dy * row.scale);
    ctx.rotate(row.angle);
    ctx.drawImage(picture, -half, -across, 2 * half, 2 * across);
    ctx.restore();
  }

  paint(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    let relit = false;
    // The first hull is on top, so it is painted last; it is also the first to be lit anew.
    const pictures = frame.hulls.map((row) => {
      const side = Math.min(LARGEST, 2 * Math.ceil((HULL_REACH * row.scale) / pixel));
      const state = stateOf(row, frame, side);
      let lit = this.lit.get(row);
      if (!lit) {
        lit = { picture: this.createCanvas(), state: '', angle: 0, reach: 1 };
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
      const { picture, angle, reach } = pictures[i] as LitHull;
      // At the scale of the roll it was lit in, so a picture a few frames old keeps its hit radius.
      const half = (HULL_REACH * row.radius) / reach;
      if (frame.hulls.slice(i + 1).some((below) => overlaps(row, below))) {
        this.paintSilhouette(ctx, row, this.gapOf(row.hull), GAP.alpha, 0, 0);
      }
      ctx.save();
      ctx.translate(row.x, row.y);
      ctx.rotate(row.angle - angle);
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
    // A picture's pixel is drawn whole when its middle is on the hull: half of it lies outside.
    lit.reach = row.radius / row.scale + unit / 2;
    light.pose(frame, row, unit);
    const [cos, sin] = [Math.cos(row.angle), Math.sin(row.angle)];
    const image = ctx.createImageData(side, side);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const wx = (x + 0.5) * unit - HULL_REACH;
        const wy = (y + 0.5) * unit - HULL_REACH;
        const o = y * side + x;
        const share = light.at(cos * wx + sin * wy, cos * wy - sin * wx, color);
        for (const c of [0, 1, 2] as const) {
          image.data[o * 4 + c] = tonemapShoulder(color[c]) * 255;
        }
        image.data[o * 4 + 3] = share * 255;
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

  /** The hull's shadow grown by `GAP.width` all round and hardened. */
  private gapOf(hull: ShipHull): HTMLCanvasElement {
    let picture = this.gaps.get(hull);
    if (!picture) {
      picture = this.createCanvas();
      picture.width = SHADOW_SIDE;
      picture.height = SHADOW_SIDE;
      const ctx = picture.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.shadowOf(hull), 0, 0);
        const image = ctx.getImageData(0, 0, SHADOW_SIDE, SHADOW_SIDE);
        const grown = Uint8ClampedArray.from(image.data);
        const out = Math.round((GAP.width * SHADOW_SIDE) / (2 * HULL_REACH));
        const alphaAt = (x: number, y: number) =>
          image.data[
            (Math.min(SHADOW_SIDE - 1, Math.max(0, y)) * SHADOW_SIDE +
              Math.min(SHADOW_SIDE - 1, Math.max(0, x))) *
              4 +
              3
          ] as number;
        for (let y = 0; y < SHADOW_SIDE; y++) {
          for (let x = 0; x < SHADOW_SIDE; x++) {
            let most = 0;
            for (let dy = -out; dy <= out; dy++) {
              for (let dx = -out; dx <= out; dx++) {
                most = Math.hypot(dx, dy) <= out ? Math.max(most, alphaAt(x + dx, y + dy)) : most;
              }
            }
            grown[(y * SHADOW_SIDE + x) * 4 + 3] = Math.min(255, most * 1.6);
          }
        }
        image.data.set(grown);
        ctx.putImageData(image, 0, 0);
      }
      this.gaps.set(hull, picture);
    }
    return picture;
  }
}
