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
  HERO_LIGHT,
  type HeroLamp,
  type HeroMood,
  type HeroSurface,
  LAMP_OUT,
  shadeHero,
} from './heroLight';
import { HERO_FLOATS, type HeroShape } from './heroShape';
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
}

export interface RasterPose {
  readonly model: Float32Array;
  readonly highlight: number;
  readonly flash: number;
  readonly out: number;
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
  readonly identity: Readonly<Rgb>;
  readonly glow: number;
  readonly deck: DeckState;
  readonly mood: HeroMood;
  readonly lamp?: HeroLamp;
  /** The bay: no cast shadow, fading into the dark. */
  readonly fog: boolean;
}

const SHADOW_SIZE = 768;
export const SHADOW_BIAS = 0.012;

function at(m: Float32Array, i: number): number {
  return m[i] as number;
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
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area) < 1e-9) {
    return;
  }
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
  const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  const inverse = 1 / area;
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - ay;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - ax;
      const wb = (px * (cy - ay) - (cx - ax) * py) * inverse;
      const wc = ((bx - ax) * py - px * (by - ay)) * inverse;
      if (wb >= 0 && wc >= 0 && wb + wc <= 1) {
        visit(y * width + x, wb, wc);
      }
    }
  }
}

/** Where a triangle's three corners start in its shape's vertices. */
type Triangle = readonly [number, number, number];

/** The unit way in from a facet triangle's hard edge: how the distance to it grows; zero for a smooth one. */
function inwardOf(v: Float32Array, of: Triangle, out: [number, number, number]): void {
  const [oa, ob, oc] = of;
  const [ea, eb, ec] = [at(v, oa + 7), at(v, ob + 7), at(v, oc + 7)];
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
  private readonly shadow = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);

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
    if (!scene.fog) {
      this.castShadow(scene);
    }
    const { view } = scene;
    const starts: number[] = [];
    let triangles = 0;
    for (const [index, part] of scene.parts.entries()) {
      starts.push(triangles);
      triangles += part.index.length / 3;
      this.rasterizePart(
        part,
        (scene.poses[index] as RasterPose).model,
        view,
        width,
        height,
        starts[index] as number
      );
    }
    this.shade(scene, starts, pixels, width, height);
  }

  private castShadow(scene: RasterScene): void {
    this.shadow.fill(-Infinity);
    const { key } = scene;
    const screen = new Float32Array(9);
    for (const [index, part] of scene.parts.slice(0, scene.casters).entries()) {
      const m = (scene.poses[index] as RasterPose).model;
      const { vertices: v, index: corners } = part;
      for (let i = 0; i < corners.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const o = (corners[i + k] as number) * HERO_FLOATS;
          toKey(key, m, at(v, o), at(v, o + 1), at(v, o + 2), screen, k * 3);
        }
        const [za, zb, zc] = [at(screen, 2), at(screen, 5), at(screen, 8)];
        scan(
          SHADOW_SIZE,
          SHADOW_SIZE,
          at(screen, 0),
          at(screen, 1),
          at(screen, 3),
          at(screen, 4),
          at(screen, 6),
          at(screen, 7),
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

  private rasterizePart(
    part: RasterPart,
    model: Float32Array,
    view: RasterView,
    width: number,
    height: number,
    first: number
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
    const { vertices: v, index } = part;
    const p = new Float32Array(9);
    for (let i = 0, triangle = first; i < index.length; i += 3, triangle++) {
      let behind = false;
      for (let k = 0; k < 3; k++) {
        const o = (index[i + k] as number) * HERO_FLOATS;
        const [x, y, z] = [at(v, o), at(v, o + 1), at(v, o + 2)];
        const w = at(m, 3) * x + at(m, 7) * y + at(m, 11) * z + at(m, 15);
        behind ||= w <= 0.05;
        p[k * 3] =
          (((at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12)) / w) * 0.5 + 0.5) * width;
        p[k * 3 + 1] =
          (0.5 - ((at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13)) / w) * 0.5) * height;
        p[k * 3 + 2] = 1 / w;
      }
      if (behind) {
        continue;
      }
      const [ia, ib, ic] = [at(p, 2), at(p, 5), at(p, 8)];
      scan(
        width,
        height,
        at(p, 0),
        at(p, 1),
        at(p, 3),
        at(p, 4),
        at(p, 6),
        at(p, 7),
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
    height: number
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
      open: 1,
      baked: 1,
      spill: 0,
      identity: scene.identity,
      glow: 0,
      highlight: 0,
      flash: 0,
    };
    for (let cell = 0; cell < width * height; cell++) {
      const triangle = this.facet[cell] as number;
      if (triangle < 0) {
        pixels[cell * 4 + 3] = 0;
        continue;
      }
      let index = starts.length - 1;
      while ((starts[index] as number) > triangle) {
        index--;
      }
      const part = scene.parts[index] as RasterPart;
      const pose = scene.poses[index] as RasterPose;
      const v = part.vertices;
      const first = (triangle - (starts[index] as number)) * 3;
      const oa = (part.index[first] as number) * HERO_FLOATS;
      const ob = (part.index[first + 1] as number) * HERO_FLOATS;
      const oc = (part.index[first + 2] as number) * HERO_FLOATS;
      const corners = [oa, ob, oc] as const;
      const wb = this.weights[cell * 2] as number;
      const wc = this.weights[cell * 2 + 1] as number;
      const wa = 1 - wb - wc;
      const mix = (k: number) => at(v, oa + k) * wa + at(v, ob + k) * wb + at(v, oc + k) * wc;
      const { p, n } = surface;
      p[0] = mix(0);
      p[1] = mix(1);
      p[2] = mix(2);
      surface.edge = mix(7);
      surface.baked = mix(8);
      surface.spill = mix(9);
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
      inwardOf(v, corners, surface.inward);
      // Models are only ever turned, moved and scaled evenly.
      const size = Math.hypot(at(m, 0), at(m, 1), at(m, 2));
      for (let i = 0; i < 9; i++) {
        surface.turn[i] = at(m, Math.floor(i / 3) * 4 + (i % 3)) / size;
      }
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
      const facing =
        world[0] * surface.view[0] + world[1] * surface.view[1] + world[2] * surface.view[2];
      if (facing < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
        for (const r of [0, 1, 2] as const) {
          world[r] = -world[r];
        }
      }
      n[0] = nx;
      n[1] = ny;
      n[2] = nz;
      surface.pixel = (this.depth[cell] as number) * perPixel;
      surface.curve = Math.min(1.5, curveOf(v, corners) * surface.pixel * 0.7);
      toKey(
        scene.key,
        m,
        p[0] + nx * SHADOW_BIAS,
        p[1] + ny * SHADOW_BIAS,
        p[2] + nz * SHADOW_BIAS,
        spot,
        0
      );
      surface.key = scene.fog ? 1 : this.lit(at(spot, 0) - 0.5, at(spot, 1) - 0.5, at(spot, 2));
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
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 1 || iy < 1 || ix >= SHADOW_SIZE - 2 || iy >= SHADOW_SIZE - 2) {
      return 1;
    }
    const fx = x - ix;
    const fy = y - iy;
    const across = [1 - fx, 1, 1, fx];
    const down = [1 - fy, 1, 1, fy];
    let lit = 0;
    for (const [j, share] of down.entries()) {
      const row = (iy + j - 1) * SHADOW_SIZE + ix - 1;
      for (const [i, part] of across.entries()) {
        lit += (this.shadow[row + i] as number) > z + 0.004 ? 0 : part * share;
      }
    }
    return lit / 9;
  }
}

/** A posed model point in the shadow map: cell x, cell y and height toward the light. */
function toKey(
  key: KeyView,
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
    (((wx * key.right[0] + wy * key.right[1] + wz * key.right[2]) / key.reach) * 0.5 + 0.5) *
    SHADOW_SIZE;
  out[offset + 1] =
    (((wx * key.up[0] + wy * key.up[1] + wz * key.up[2]) / key.reach) * 0.5 + 0.5) * SHADOW_SIZE;
  out[offset + 2] = wx * key.toward[0] + wy * key.toward[1] + wz * key.toward[2];
}
