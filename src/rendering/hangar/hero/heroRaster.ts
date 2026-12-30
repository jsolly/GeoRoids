/**
 * The Canvas 2D twin's software rasterizer for hero models: a depth buffer
 * keeps the nearest facet at every pixel, then each covered pixel is lit once
 * by `shadeHero` with the key's shadow map and the contact-shadow grids, the
 * same inputs the WebGL2 shader reads.
 */

import type { Rgb } from '../../scene/shading';
import {
  bayFog,
  type DeckState,
  glassCover,
  HERO_LIGHT,
  type HeroLamp,
  type HeroMood,
  type HeroSurface,
  LAMP_OUT,
  shadeHero,
} from './heroLight';
import { HERO_FLOATS, type HeroShape, PLATE_FLOATS } from './heroShape';
import { groundAt, type OcclusionGrid, occlusionAt } from './occlusion';
import type { HeroMaterial, Vec3 } from './solid';

/** The key light's view of the stage: an orthographic box round `centre`. */
export interface KeyView {
  /** Unit world direction toward the light, and the shadow map's axes square to it. */
  readonly toward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly centre: Vec3;
  /** Half size of the box, in model units. */
  readonly reach: number;
}

interface RasterPart extends HeroShape {
  readonly seam: Vec3;
  /** Contact shadow of the part by itself, or null for a set that has none. */
  readonly alone: OcclusionGrid | null;
  readonly clear?: boolean;
  readonly seat?: Float32Array | null;
}

export interface RasterPose {
  readonly model: Float32Array;
  readonly highlight: number;
  readonly flash: number;
  readonly out: number;
  /** Where a pilot's moving part has taken the way into the seat; see `HeroPart.seat`. */
  readonly seat?: Float32Array;
}

interface RasterView {
  readonly viewProjection: Float32Array;
  /** World to shading axes, column-major. */
  readonly toShade: Float32Array;
  readonly eye: Vec3;
  readonly focalPx: number;
  readonly width: number;
  readonly height: number;
}

interface RasterScene {
  readonly parts: readonly RasterPart[];
  readonly poses: readonly RasterPose[];
  /** How many of the parts, from the first, cast the key's shadow. */
  readonly casters: number;
  /** Contact shadow with every part seated; null when the parts are not one model. */
  readonly whole: OcclusionGrid | null;
  /**
   * The model standing on the parts from index `from` on: its contact shadow falls on them, and
   * they are lit in a mood of their own.
   */
  readonly standing?: {
    readonly mood: HeroMood;
    readonly grid: OcclusionGrid;
    readonly toModel: Float32Array;
    readonly from: number;
  };
  readonly view: RasterView;
  readonly key: KeyView;
  /** Which light `key` is: the key unless the lamp outshines it. */
  readonly shadow?: 'key' | 'lamp';
  readonly identity: Readonly<Rgb>;
  readonly glow: number;
  readonly deck: DeckState;
  readonly mood: HeroMood;
  readonly lamp?: HeroLamp;
  /** The bay: no cast shadow, fading into the dark. */
  readonly fog: boolean;
}

/** Cells a side of the shadow map at most, and how many it has to each pixel of the picture. */
const SHADOW = { most: 768, perPixel: 2 } as const;
export const SHADOW_BIAS = 0.012;

function at(m: Float32Array, i: number): number {
  return m[i] as number;
}

/** A part's facets for one size on screen, each shared position told apart once. */
interface Corners {
  /** x, y, z per position. */
  readonly points: Float32Array;
  /** Per facet: where its three positions start in `points`, then which of the part's facets it is. */
  readonly facets: Uint32Array;
}
/**
 * The model's detail to draw at a size: positions fall into cells this many pixels across, and a
 * facet with two corners in one cell, too thin to see, is left out. A hull has 100,000 facets,
 * more than a small picture of it has pixels.
 */
const CELL = { pixels: 0.8, finest: 0.006 } as const;
const cornersOf = new WeakMap<Float32Array, Map<number, Corners>>();

/** A shape for pixels of `pixel` model units: exact until those are coarser than the finest cell. */
function corners({ vertices, index }: HeroShape, pixel: number): Corners {
  const steps = Math.floor(Math.log2((pixel * CELL.pixels) / CELL.finest) * 2);
  const cell = steps < 0 ? 0 : CELL.finest * 2 ** (steps / 2);
  let sizes = cornersOf.get(vertices);
  if (!sizes) {
    sizes = new Map();
    cornersOf.set(vertices, sizes);
  }
  const known = sizes.get(cell);
  if (known !== undefined) {
    return known;
  }
  const facets: number[] = [];
  const points: number[] = [];
  const seen = new Map<string, number>();
  const placed = (value: number) => (cell > 0 ? Math.round(value / cell) * cell : value);
  const starts: number[] = [];
  for (let o = 0; o < vertices.length; o += HERO_FLOATS) {
    const x = placed(at(vertices, o));
    const y = placed(at(vertices, o + 1));
    const z = placed(at(vertices, o + 2));
    const key = `${x},${y},${z}`;
    let start = seen.get(key);
    if (start === undefined) {
      start = points.length;
      seen.set(key, start);
      points.push(x, y, z);
    }
    starts.push(start);
  }
  const startOf = (i: number) => starts[index[i] as number] as number;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [startOf(i), startOf(i + 1), startOf(i + 2)];
    if (a !== b && b !== c && a !== c) {
      facets.push(a, b, c, i / 3);
    }
  }
  const made = { points: Float32Array.from(points), facets: Uint32Array.from(facets) };
  sizes.set(cell, made);
  return made;
}

/** Whether a screen triangle covers the middle of any pixel: most of a hull's facets cover none. */
function covers(p: Float32Array, a: number, b: number, c: number, width: number, height: number) {
  const ax = at(p, a);
  const bx = at(p, b);
  const cx = at(p, c);
  if (
    Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)) >
    Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))
  ) {
    return false;
  }
  const ay = at(p, a + 1);
  const by = at(p, b + 1);
  const cy = at(p, c + 1);
  return (
    Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)) <=
    Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5))
  );
}

/** Visit every covered pixel of a screen triangle with its barycentric weights. */
function scan(
  width: number,
  height: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  visit: (index: number, wb: number, wc: number) => void
): void {
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
  const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area) < 1e-9) {
    return;
  }
  const stepB = (cy - ay) / area;
  const stepC = (ay - by) / area;
  const from = x0 + 0.5 - ax;
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - ay;
    const rowB = from * stepB - ((cx - ax) / area) * py;
    const rowC = from * stepC + ((bx - ax) / area) * py;
    for (let x = x0; x <= x1; x++) {
      const wb = rowB + (x - x0) * stepB;
      const wc = rowC + (x - x0) * stepC;
      if (wb >= 0 && wc >= 0 && wb + wc <= 1) {
        visit(y * width + x, wb, wc);
      }
    }
  }
}

/** Where a corner keeps the distance to its face's nearest hard edge (`HERO_FLOATS`). */
const EDGE_FLOAT = 7;

/** Where a triangle's three corners start in its shape's vertices. */
type Triangle = readonly [number, number, number];

/**
 * The unit way over a facet triangle in which float `which` of its corners grows, zero where it does
 * not: in from the hard edge for the distance to it, along and across the plate for a place on it.
 */
function climbOf(
  v: Float32Array,
  of: Triangle,
  which: number,
  out: [number, number, number]
): void {
  const [oa, ob, oc] = of;
  const [ea, eb, ec] = [at(v, oa + which), at(v, ob + which), at(v, oc + which)];
  out.fill(0);
  if (Math.abs(eb - ea) + Math.abs(ec - ea) < 1e-6) {
    return;
  }
  const b: number[] = [];
  const c: number[] = [];
  let [bb, bc, cc] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const x = at(v, ob + k) - at(v, oa + k);
    const y = at(v, oc + k) - at(v, oa + k);
    b.push(x);
    c.push(y);
    bb += x * x;
    bc += x * y;
    cc += y * y;
  }
  const area = bb * cc - bc * bc;
  if (area < 1e-16) {
    return;
  }
  const alongB = ((eb - ea) * cc - (ec - ea) * bc) / area;
  const alongC = ((ec - ea) * bb - (eb - ea) * bc) / area;
  for (const k of [0, 1, 2] as const) {
    out[k] = (b[k] as number) * alongB + (c[k] as number) * alongC;
  }
  const length = Math.hypot(out[0], out[1], out[2]) || 1;
  for (const k of [0, 1, 2] as const) {
    out[k] /= length;
  }
}

/** The most a facet triangle's normal turns along one of its sides, radians per model unit. */
function curveOf(v: Float32Array, [oa, ob, oc]: Triangle): number {
  let most = 0;
  for (const [a, b] of [
    [oa, ob],
    [ob, oc],
    [oc, oa],
  ] as const) {
    const run = Math.hypot(
      at(v, b) - at(v, a),
      at(v, b + 1) - at(v, a + 1),
      at(v, b + 2) - at(v, a + 2)
    );
    const turn = Math.hypot(
      at(v, b + 3) - at(v, a + 3),
      at(v, b + 4) - at(v, a + 4),
      at(v, b + 5) - at(v, a + 5)
    );
    most = Math.max(most, turn / Math.max(1e-5, run));
  }
  return most;
}

export class HeroRaster {
  private depth = new Float32Array(0);
  private facet = new Int32Array(0);
  private weights = new Float32Array(0);
  /** Which triangles turn the side their normal stands on to the viewer. */
  private fronts = new Uint8Array(0);
  private readonly shadow = new Float32Array(SHADOW.most ** 2);
  /** Cells a side the map has for this picture: a small one cannot show a fine one's edges. */
  private side: number = SHADOW.most;
  /** The part in hand's positions, projected. */
  private projected = new Float32Array(0);

  /** Draw the parts into `pixels` (RGBA, straight alpha), `width` by `height`. */
  draw(scene: RasterScene, pixels: Uint8ClampedArray, width: number, height: number): void {
    const count = width * height;
    if (this.depth.length !== count) {
      this.depth = new Float32Array(count);
      this.facet = new Int32Array(count);
      this.weights = new Float32Array(count * 2);
    }
    this.depth.fill(Infinity);
    this.facet.fill(-1);
    const { view } = scene;
    // The size of a pixel where the model stands, a part's own scale apart. The stage's depths are
    // in its own units, which `focalPx` answers to, so this is the depth the picture is drawn at.
    const [cx, cy, cz] = scene.key.centre;
    const vp = view.viewProjection;
    const depth = at(vp, 3) * cx + at(vp, 7) * cy + at(vp, 11) * cz + at(vp, 15);
    const pixel = (Math.max(0, depth) * view.height) / height / view.focalPx;
    if (!scene.fog) {
      this.castShadow(scene, pixel);
    }
    const starts: number[] = [];
    let triangles = 0;
    const most = scene.parts.reduce((sum, part) => sum + part.index.length, 0) / 3;
    if (this.fronts.length < most) {
      this.fronts = new Uint8Array(most);
    }
    for (const part of scene.parts) {
      starts.push(triangles);
      triangles += part.index.length / 3;
    }
    const layer = (clear: boolean) => {
      for (const [index, part] of scene.parts.entries()) {
        if ((part.clear ?? false) === clear) {
          this.rasterizePart(
            part,
            (scene.poses[index] as RasterPose).model,
            view,
            width,
            height,
            starts[index] as number,
            pixel
          );
        }
      }
      this.shade(scene, starts, pixels, width, height, clear);
    };
    layer(false);
    if (scene.parts.some((part) => part.clear)) {
      // Panes go over the lit picture, each tested against the depth that is already there.
      this.facet.fill(-1);
      layer(true);
    }
  }

  private castShadow(scene: RasterScene, pixel: number): void {
    const { key } = scene;
    this.side = Math.min(SHADOW.most, Math.ceil((SHADOW.perPixel * 2 * key.reach) / pixel));
    const { side } = this;
    this.shadow.fill(-Infinity, 0, side * side);
    for (const [index, part] of scene.parts.slice(0, scene.casters).entries()) {
      if (part.clear) {
        continue;
      }
      const m = (scene.poses[index] as RasterPose).model;
      const { points, facets } = corners(part, pixel);
      const screen = this.room(points.length);
      for (let i = 0; i < points.length; i += 3) {
        toKey(key, side, m, at(points, i), at(points, i + 1), at(points, i + 2), screen, i);
      }
      for (let i = 0; i < facets.length; i += 4) {
        const a = facets[i] as number;
        const b = facets[i + 1] as number;
        const c = facets[i + 2] as number;
        if (!covers(screen, a, b, c, side, side)) {
          continue;
        }
        const za = at(screen, a + 2);
        const zb = at(screen, b + 2);
        const zc = at(screen, c + 2);
        scan(
          side,
          side,
          at(screen, a),
          at(screen, a + 1),
          at(screen, b),
          at(screen, b + 1),
          at(screen, c),
          at(screen, c + 1),
          (cell, wb, wc) => {
            const z = za + (zb - za) * wb + (zc - za) * wc;
            if (z > (this.shadow[cell] as number)) {
              this.shadow[cell] = z;
            }
          }
        );
      }
    }
  }

  private room(floats: number): Float32Array {
    if (this.projected.length < floats) {
      this.projected = new Float32Array(floats);
    }
    return this.projected;
  }

  private rasterizePart(
    part: RasterPart,
    model: Float32Array,
    view: RasterView,
    width: number,
    height: number,
    first: number,
    pixel: number
  ): void {
    const vp = view.viewProjection;
    const m = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        m[c * 4 + r] =
          at(vp, r) * at(model, c * 4) +
          at(vp, 4 + r) * at(model, c * 4 + 1) +
          at(vp, 8 + r) * at(model, c * 4 + 2) +
          at(vp, 12 + r) * at(model, c * 4 + 3);
      }
    }
    const { points, facets } = corners(part, pixel);
    // Screen x and y, then one over the view depth: zero or less behind the camera.
    const p = this.room(points.length);
    for (let i = 0; i < points.length; i += 3) {
      const x = at(points, i);
      const y = at(points, i + 1);
      const z = at(points, i + 2);
      const w = at(m, 3) * x + at(m, 7) * y + at(m, 11) * z + at(m, 15);
      p[i] = (((at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12)) / w) * 0.5 + 0.5) * width;
      p[i + 1] =
        (0.5 - ((at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13)) / w) * 0.5) * height;
      p[i + 2] = w <= 0.05 ? 0 : 1 / w;
    }
    for (let i = 0; i < facets.length; i += 4) {
      const triangle = first + (facets[i + 3] as number);
      const a = facets[i] as number;
      const b = facets[i + 1] as number;
      const c = facets[i + 2] as number;
      const ia = at(p, a + 2);
      const ib = at(p, b + 2);
      const ic = at(p, c + 2);
      if (ia <= 0 || ib <= 0 || ic <= 0 || !covers(p, a, b, c, width, height)) {
        continue;
      }
      this.fronts[triangle] =
        (at(p, b) - at(p, a)) * (at(p, c + 1) - at(p, a + 1)) -
          (at(p, c) - at(p, a)) * (at(p, b + 1) - at(p, a + 1)) <
        0
          ? 1
          : 0;
      scan(
        width,
        height,
        at(p, a),
        at(p, a + 1),
        at(p, b),
        at(p, b + 1),
        at(p, c),
        at(p, c + 1),
        (cell, wb, wc) => {
          const inverse = ia + (ib - ia) * wb + (ic - ia) * wc;
          const depth = 1 / inverse;
          if (depth < (this.depth[cell] as number)) {
            this.depth[cell] = depth;
            this.facet[cell] = triangle;
            this.weights[cell * 2] = (wb * ib) / inverse;
            this.weights[cell * 2 + 1] = (wc * ic) / inverse;
          }
        }
      );
    }
  }

  private shade(
    scene: RasterScene,
    starts: readonly number[],
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    clear: boolean
  ): void {
    const { view } = scene;
    const world: [number, number, number] = [0, 0, 1];
    const perPixel = view.height / height / view.focalPx;
    const out: Rgb = [0, 0, 0];
    const spot = new Float32Array(3);
    const surface: HeroSurface = {
      material: 0,
      tone: 0,
      edge: 0,
      p: [0, 0, 0],
      n: [0, 0, 1],
      inward: [0, 0, 0],
      turn: new Float32Array(9),
      toShade: view.toShade,
      at: [0, 0, 0],
      sight: [0, 0, 1],
      view: [0, 0, 1],
      pixel: perPixel,
      curve: 0,
      key: 1,
      lamp: 1,
      open: 1,
      baked: 1,
      spill: 0,
      along: 0,
      across: 0,
      length: 0,
      width: 0,
      worn: 0,
      runAlong: [0, 0, 0],
      runAcross: [0, 0, 0],
      identity: scene.identity,
      glow: 0,
      highlight: 0,
      flash: 0,
      seat: null,
      still: null,
    };
    // What the pixel before was in: most share its triangle, and nearly all its part.
    let last = -1;
    let index = -1;
    let size = 1;
    let curve = 0;
    let v: Float32Array = new Float32Array(0);
    let [oa, ob, oc] = [0, 0, 0];
    let [wa, wb, wc] = [0, 0, 0];
    const mix = (k: number) => at(v, oa + k) * wa + at(v, ob + k) * wb + at(v, oc + k) * wc;
    for (let cell = 0; cell < width * height; cell++) {
      const triangle = this.facet[cell] as number;
      if (triangle < 0) {
        if (!clear) {
          pixels[cell * 4 + 3] = 0;
        }
        continue;
      }
      if (triangle !== last) {
        last = triangle;
        const before = index;
        index = starts.length - 1;
        while ((starts[index] as number) > triangle) {
          index--;
        }
        const { index: corner, vertices } = scene.parts[index] as RasterPart;
        v = vertices;
        const first = (triangle - (starts[index] as number)) * 3;
        oa = (corner[first] as number) * HERO_FLOATS;
        ob = (corner[first + 1] as number) * HERO_FLOATS;
        oc = (corner[first + 2] as number) * HERO_FLOATS;
        climbOf(vertices, [oa, ob, oc], EDGE_FLOAT, surface.inward);
        climbOf(vertices, [oa, ob, oc], PLATE_FLOATS, surface.runAlong);
        climbOf(vertices, [oa, ob, oc], PLATE_FLOATS + 1, surface.runAcross);
        curve = curveOf(vertices, [oa, ob, oc]);
        surface.length = at(v, oa + PLATE_FLOATS + 2);
        surface.width = at(v, oa + PLATE_FLOATS + 3);
        surface.worn = at(v, oa + PLATE_FLOATS + 4);
        if (index !== before) {
          // Models are only ever turned, moved and scaled evenly.
          const { model, seat } = scene.poses[index] as RasterPose;
          surface.still = (scene.parts[index] as RasterPart).seat ?? null;
          surface.seat = seat ?? surface.still;
          size = Math.hypot(at(model, 0), at(model, 1), at(model, 2));
          for (let i = 0; i < 9; i++) {
            surface.turn[i] = at(model, Math.floor(i / 3) * 4 + (i % 3)) / size;
          }
        }
      }
      const part = scene.parts[index] as RasterPart;
      const pose = scene.poses[index] as RasterPose;
      wb = this.weights[cell * 2] as number;
      wc = this.weights[cell * 2 + 1] as number;
      wa = 1 - wb - wc;
      const { p, n } = surface;
      p[0] = mix(0);
      p[1] = mix(1);
      p[2] = mix(2);
      surface.edge = mix(EDGE_FLOAT);
      surface.baked = mix(8);
      surface.spill = mix(9);
      surface.along = mix(PLATE_FLOATS);
      surface.across = mix(PLATE_FLOATS + 1);
      const code = mix(6);
      surface.material = Math.floor(code + 0.001) as HeroMaterial;
      surface.tone = code - surface.material;
      const m = pose.model;
      const wx = at(m, 0) * p[0] + at(m, 4) * p[1] + at(m, 8) * p[2] + at(m, 12);
      const wy = at(m, 1) * p[0] + at(m, 5) * p[1] + at(m, 9) * p[2] + at(m, 13);
      const wz = at(m, 2) * p[0] + at(m, 6) * p[1] + at(m, 10) * p[2] + at(m, 14);
      surface.at[0] = wx;
      surface.at[1] = wy;
      surface.at[2] = wz;
      const vx = view.eye[0] - wx;
      const vy = view.eye[1] - wy;
      const vz = view.eye[2] - wz;
      const reach = Math.hypot(vx, vy, vz);
      surface.view[0] = vx / reach;
      surface.view[1] = vy / reach;
      surface.view[2] = vz / reach;
      let nx = mix(3);
      let ny = mix(4);
      let nz = mix(5);
      const long = Math.hypot(nx, ny, nz) || 1;
      nx /= long;
      ny /= long;
      nz /= long;
      for (const r of [0, 1, 2] as const) {
        world[r] = (at(m, r) * nx + at(m, 4 + r) * ny + at(m, 8 + r) * nz) / size;
      }
      for (const c of [0, 1, 2] as const) {
        surface.sight[c] =
          (at(m, c * 4) * surface.view[0] +
            at(m, c * 4 + 1) * surface.view[1] +
            at(m, c * 4 + 2) * surface.view[2]) /
          size;
      }
      if (!this.fronts[triangle]) {
        for (const r of [0, 1, 2] as const) {
          world[r] = -world[r];
        }
      }
      // A rounded face still shows its own light where its shared normal leans past the horizon.
      const facing =
        world[0] * surface.view[0] + world[1] * surface.view[1] + world[2] * surface.view[2];
      if (facing < 0) {
        const length = Math.sqrt(1 - facing * facing);
        for (const r of [0, 1, 2] as const) {
          world[r] = (world[r] - surface.view[r] * facing) / length;
        }
      }
      nx = (at(m, 0) * world[0] + at(m, 1) * world[1] + at(m, 2) * world[2]) / size;
      ny = (at(m, 4) * world[0] + at(m, 5) * world[1] + at(m, 6) * world[2]) / size;
      nz = (at(m, 8) * world[0] + at(m, 9) * world[1] + at(m, 10) * world[2]) / size;
      n[0] = nx;
      n[1] = ny;
      n[2] = nz;
      surface.pixel = (this.depth[cell] as number) * perPixel;
      surface.curve = Math.min(1.5, curve * surface.pixel * 0.7);
      toKey(
        scene.key,
        this.side,
        m,
        p[0] + nx * SHADOW_BIAS,
        p[1] + ny * SHADOW_BIAS,
        p[2] + nz * SHADOW_BIAS,
        spot,
        0
      );
      const shaded = scene.fog ? 1 : this.lit(at(spot, 0) - 0.5, at(spot, 1) - 0.5, at(spot, 2));
      surface.key = scene.shadow === 'lamp' ? 1 : shaded;
      surface.lamp = scene.shadow === 'lamp' ? shaded : 1;
      const seated = scene.whole ? 1 - Math.min(1, Math.max(0, pose.out)) : 0;
      let open = 0;
      if (scene.whole && seated > 0) {
        open += seated * occlusionAt(scene.whole, p[0], p[1], p[2], nx, ny, nz);
      }
      if (seated < 1) {
        open +=
          (1 - seated) * (part.alone ? occlusionAt(part.alone, p[0], p[1], p[2], nx, ny, nz) : 1);
      }
      const { standing } = scene;
      const onDeck = standing !== undefined && index >= standing.from;
      if (onDeck && world[2] > 0.5) {
        const g = standing.toModel;
        const tall = Math.hypot(at(g, 8), at(g, 9), at(g, 10));
        open *= groundAt(
          standing.grid,
          at(g, 0) * wx + at(g, 4) * wy + at(g, 8) * wz + at(g, 12),
          at(g, 1) * wx + at(g, 5) * wy + at(g, 9) * wz + at(g, 13),
          at(g, 2) * wx + at(g, 6) * wy + at(g, 10) * wz + at(g, 14),
          [at(g, 8) / tall, at(g, 9) / tall, at(g, 10) / tall]
        );
      }
      surface.open = open;
      surface.glow = scene.glow * (1 + 0.4 * Math.min(1, pose.highlight));
      surface.highlight = pose.highlight;
      surface.flash =
        pose.flash > 0
          ? pose.flash *
            Math.exp(
              -(
                (Math.hypot(p[0] - part.seam[0], p[1] - part.seam[1], p[2] - part.seam[2]) /
                  HERO_LIGHT.flashReach) **
                2
              )
            )
          : 0;
      shadeHero(
        surface,
        scene.deck,
        onDeck ? standing.mood : scene.mood,
        scene.lamp ?? LAMP_OUT,
        out
      );
      if (scene.fog) {
        bayFog(out, wx, wy);
      }
      if (clear) {
        // Straight alpha: what the pane mirrors lies over the view through it.
        const cover = glassCover(p, n, surface.sight);
        const under = (pixels[cell * 4 + 3] as number) / 255;
        const alpha = cover + under * (1 - cover);
        for (const c of [0, 1, 2] as const) {
          const behind = ((pixels[cell * 4 + c] as number) / 255) * under * (1 - cover);
          pixels[cell * 4 + c] = ((out[c] + behind) / alpha) * 255;
        }
        pixels[cell * 4 + 3] = alpha * 255;
        continue;
      }
      pixels[cell * 4] = out[0] * 255;
      pixels[cell * 4 + 1] = out[1] * 255;
      pixels[cell * 4 + 2] = out[2] * 255;
      pixels[cell * 4 + 3] = 255;
    }
  }

  /** The nearest surface's view depth at a pixel of the last draw, or Infinity where it is empty. */
  depthAt(x: number, y: number, width: number): number {
    return this.depth[Math.floor(y) * width + Math.floor(x)] ?? Infinity;
  }

  /** Share of the key reaching a point: three by three cells of the shadow map, slid under it. */
  private lit(x: number, y: number, z: number): number {
    const { side } = this;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 1 || iy < 1 || ix >= side - 2 || iy >= side - 2) {
      return 1;
    }
    const fx = x - ix;
    const fy = y - iy;
    const across = [1 - fx, 1, 1, fx];
    const down = [1 - fy, 1, 1, fy];
    // A wider cell spans more of a slope's height.
    const slack = (0.004 * SHADOW.most) / side;
    let lit = 0;
    for (const [j, share] of down.entries()) {
      const row = (iy + j - 1) * side + ix - 1;
      for (const [i, part] of across.entries()) {
        lit += (this.shadow[row + i] as number) > z + slack ? 0 : part * share;
      }
    }
    return lit / 9;
  }
}

/** A posed model point in the shadow map: cell x, cell y and height toward the light. */
function toKey(
  key: KeyView,
  side: number,
  m: Float32Array,
  x: number,
  y: number,
  z: number,
  out: Float32Array,
  offset: number
): void {
  const wx = at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12) - key.centre[0];
  const wy = at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13) - key.centre[1];
  const wz = at(m, 2) * x + at(m, 6) * y + at(m, 10) * z + at(m, 14) - key.centre[2];
  out[offset] =
    (((wx * key.right[0] + wy * key.right[1] + wz * key.right[2]) / key.reach) * 0.5 + 0.5) * side;
  out[offset + 1] =
    (((wx * key.up[0] + wy * key.up[1] + wz * key.up[2]) / key.reach) * 0.5 + 0.5) * side;
  out[offset + 2] = wx * key.toward[0] + wy * key.toward[1] + wz * key.toward[2];
}
