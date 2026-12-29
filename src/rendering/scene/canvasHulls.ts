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
import { HullLight, YIELD_DIM } from './shipLight';
import { HULL_MAP, HULL_REACH } from './shipPictures';
import {
  POOL_FIRE_LIGHT,
  poolDepth,
  poolFire,
  poolStrength,
  SHIP_POOL,
  shadeUnderFire,
} from './shipPool';

/** The largest picture a hull is lit into, in pixels a side. */
const LARGEST = 144;
/** Pixels a side of a hull's soft shadow. */
const SHADOW_SIDE = 64;
/** How it falls from a level hull, model units, its strength, and how far a full bank slides it. */
const SHADOW = { offset: 0.3, alpha: 0.75, bankSlide: 0.72 } as const;
/** The closer shadow a hull lays on another it flies over; a glow along its outline in its pilot's colour parts the two. */
const CONTACT = { offset: 0.1, alpha: 0.9 } as const;
/** How far in from its outline that glow reaches, in pixels of the hull's picture, and its strength. */
const CROSSING_RIM = { width: 2, alpha: 0.5 } as const;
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
    Math.round(row.gimbal * 60),
    Math.round(row.recoil * 2),
    Math.round(row.engine * 4),
    Math.round(row.muzzle * 3),
    Math.round(row.yields * 4),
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

/** Lay a glow of `tint` inside the outline of what `image` holds, brightest at the edge. */
function ring({ data, width: side }: ImageData, tint: Readonly<Rgb>): void {
  const cover = Uint8Array.from({ length: side * side }, (_, o) => data[o * 4 + 3] as number);
  const reach = CROSSING_RIM.width;
  for (let o = 0; o < cover.length; o++) {
    const [x, y] = [o % side, Math.floor(o / side)];
    let near = 0;
    for (let v = y - reach; v <= y + reach; v++) {
      for (let u = x - reach; u <= x + reach; u++) {
        near += u >= 0 && v >= 0 && u < side && v < side ? (cover[v * side + u] as number) : 0;
      }
    }
    const open = 1 - near / (255 * (2 * reach + 1) ** 2);
    const share = Math.min(1, 2 * open) * CROSSING_RIM.alpha;
    for (const c of [0, 1, 2] as const) {
      const at = o * 4 + c;
      data[at] = (data[at] as number) + tint[c] * 255 * share;
    }
  }
}

export class CanvasHulls {
  private readonly lights = new WeakMap<ShipHull, HullLight>();
  private readonly shadows = new WeakMap<ShipHull, HTMLCanvasElement>();
  private readonly lit = new WeakMap<HullRow, LitHull>();

  private poolPicture: HTMLCanvasElement | null = null;

  constructor(private readonly createCanvas: () => HTMLCanvasElement) {}

  /** Take the painted floor down round every ship, the deepest shade that reaches a pixel, and lay their fire on it. */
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
        let fire = 0;
        const light: Rgb = [0, 0, 0];
        for (const ship of pools) {
          const dx = x0 + column * cell - ship.x;
          const dy = y0 + row * cell - ship.y;
          depth = Math.max(depth, poolDepth(Math.hypot(dx, dy), ship.radius, poolStrength(ship)));
          const burning = poolFire(ship, dx, dy);
          fire += burning;
          for (const c of [0, 1, 2] as const) {
            light[c] += burning * ship.identity[c] * POOL_FIRE_LIGHT;
          }
        }
        // The canvas keeps colour apart from cover, so light with no shade to lie in brings its own.
        const shaded = shadeUnderFire(depth, fire);
        for (const c of [0, 1, 2] as const) {
          light[c] += shaded * SHIP_POOL.sky[c];
        }
        const cover = Math.min(1, Math.max(shaded, ...light));
        const o = (row * width + column) * 4;
        for (const c of [0, 1, 2] as const) {
          image.data[o + c] = cover > 0 ? (light[c] / cover) * 255 : 0;
        }
        image.data[o + 3] = cover * 255;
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
    const crossing = frame.hulls.map((row, i) =>
      frame.hulls.slice(i + 1).some((below) => overlaps(row, below))
    );
    const pictures = frame.hulls.map((row, i) => {
      const side = Math.min(LARGEST, 2 * Math.ceil((HULL_REACH * row.scale) / pixel));
      const ringed = crossing[i] === true && row.spread === 0;
      const state = `${stateOf(row, frame, side)}|${ringed}`;
      let lit = this.lit.get(row);
      if (!lit) {
        lit = { picture: this.createCanvas(), state: '', angle: 0, reach: 1 };
        this.lit.set(row, lit);
        this.light(lit, frame, row, side, state, ringed);
      } else if (lit.state !== state && !relit) {
        relit = true;
        this.light(lit, frame, row, side, state, ringed);
      }
      return lit;
    });
    for (let i = pictures.length - 1; i >= 0; i--) {
      const row = frame.hulls[i] as HullRow;
      const { picture, angle, reach } = pictures[i] as LitHull;
      // At the scale of the roll it was lit in, so a picture a few frames old keeps its hit radius.
      const half = (HULL_REACH * row.radius) / reach;
      if (crossing[i] === true) {
        const [dx, dy] = SHADOW_DIRECTION.map((way) => way * CONTACT.offset) as [number, number];
        this.paintSilhouette(ctx, row, this.shadowOf(row.hull), CONTACT.alpha, dx, dy);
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
  private light(
    lit: LitHull,
    frame: SceneFrame,
    row: HullRow,
    side: number,
    state: string,
    ringed: boolean
  ): void {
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
    const kept = 1 - YIELD_DIM * row.yields;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const wx = (x + 0.5) * unit - HULL_REACH;
        const wy = (y + 0.5) * unit - HULL_REACH;
        const o = y * side + x;
        const share = light.at(cos * wx + sin * wy, cos * wy - sin * wx, color);
        for (const c of [0, 1, 2] as const) {
          image.data[o * 4 + c] = tonemapShoulder(color[c] * kept) * 255;
        }
        image.data[o * 4 + 3] = share * 255;
      }
    }
    if (ringed) {
      ring(image, row.identity);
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
