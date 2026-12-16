/**
 * The fissure network inside a rock: the boundaries of the Voronoi cells of a
 * few seeded sites in the rock's unit disk. Veins glow faintly in a pristine
 * rock (a crystal's are its light, an ice block's its frost) and burn as
 * damage spreads them from a seeded fault on the rim across the body. The
 * WebGL2 rock shader measures each pixel's distance to the nearest cell
 * boundary with `ROCK_VEIN_GLSL`; the Canvas 2D twin strokes the same
 * boundaries as segments (`rockVeinSegments`), so both backends draw one
 * network.
 */

import { rockHash } from './rockGeometry';
import { glslFloat } from './shading';

/** Most sites a network has; a mineral's `veinSites` picks how many it uses. */
const ROCK_VEIN_MAX_SITES = 9;

/** How damage spreads the fissures: they burn first near the fault and reach `reach × damage` from it. */
const ROCK_FAULT = {
  reach: 2.6,
  /** Width of the burning front, in rock-local units. */
  front: 0.45,
} as const;

const SITE_SALT = 160;
const FAULT_SALT = 190;
const PAIR_SALT = 200;

/** Writes site `i` of `count` (rock-local, unit disk) into `out`. */
function rockVeinSite(seed: number, i: number, count: number, out: [number, number]): void {
  const angle = ((i + 0.15 + 0.7 * rockHash(seed, SITE_SALT + i * 2)) / count) * Math.PI * 2;
  const radius = 0.18 + 0.72 * Math.sqrt(rockHash(seed, SITE_SALT + i * 2 + 1));
  out[0] = Math.cos(angle) * radius;
  out[1] = Math.sin(angle) * radius;
}

/** The seeded point on the rim where damage fissures first open. */
function rockFault(seed: number, out: [number, number]): void {
  const angle = rockHash(seed, FAULT_SALT) * Math.PI * 2;
  out[0] = Math.cos(angle) * 0.85;
  out[1] = Math.sin(angle) * 0.85;
}

/** Brightness share of the boundary between cells `a` and `b`, so some veins run brighter. */
function rockVeinPair(seed: number, a: number, b: number): number {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  return 0.45 + 0.55 * rockHash(seed, PAIR_SALT + low * 11 + high);
}

/**
 * How much a vein at rock-local (x, y) burns from damage: 0 beyond the
 * spreading front, 1 well behind it. The GLSL `rockFaultSpread` is the same.
 */
export function rockFaultSpread(seed: number, x: number, y: number, damage: number): number {
  if (damage <= 0) {
    return 0;
  }
  rockFault(seed, fault);
  const reach = damage * ROCK_FAULT.reach;
  const distance = Math.hypot(x - fault[0], y - fault[1]);
  const t = Math.min(1, Math.max(0, (reach - distance) / ROCK_FAULT.front));
  return t * t * (3 - 2 * t);
}

const fault: [number, number] = [0, 0];
const site: [number, number] = [0, 0];
const segmentCache = new Map<number, Float32Array>();

/**
 * Cell boundaries of a rock's network as segments in rock-local units, five
 * floats each: ax, ay, bx, by, brightness share. Cached per seed and count.
 */
export function rockVeinSegments(seed: number, count: number): Float32Array {
  const key = seed * 16 + count;
  const cached = segmentCache.get(key);
  if (cached) {
    return cached;
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < count; i++) {
    rockVeinSite(seed, i, count, site);
    xs.push(site[0]);
    ys.push(site[1]);
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const pix = xs[i] as number;
      const piy = ys[i] as number;
      const pjx = xs[j] as number;
      const pjy = ys[j] as number;
      const mx = (pix + pjx) / 2;
      const my = (piy + pjy) / 2;
      const length = Math.hypot(pjx - pix, pjy - piy);
      const dx = -(pjy - piy) / length;
      const dy = (pjx - pix) / length;
      // The bisector inside the unit disk: |m + d t| <= 1.
      const b = mx * dx + my * dy;
      const c = mx * mx + my * my - 1;
      const disc = b * b - c;
      if (disc <= 0) {
        continue;
      }
      let t0 = -b - Math.sqrt(disc);
      let t1 = -b + Math.sqrt(disc);
      // Keep the part nearer i (and j) than every other site.
      for (let k = 0; k < count && t0 < t1; k++) {
        if (k === i || k === j) {
          continue;
        }
        const pkx = xs[k] as number;
        const pky = ys[k] as number;
        const ex = pkx - pix;
        const ey = pky - piy;
        const limit = (pkx * pkx + pky * pky - pix * pix - piy * piy) / 2 - (mx * ex + my * ey);
        const slope = dx * ex + dy * ey;
        if (Math.abs(slope) < 1e-9) {
          if (limit < 0) {
            t1 = t0;
          }
        } else if (slope > 0) {
          t1 = Math.min(t1, limit / slope);
        } else {
          t0 = Math.max(t0, limit / slope);
        }
      }
      if (t1 - t0 > 1e-4) {
        out.push(mx + dx * t0, my + dy * t0, mx + dx * t1, my + dy * t1, rockVeinPair(seed, i, j));
      }
    }
  }
  const segments = Float32Array.from(out);
  if (segmentCache.size > 4096) {
    segmentCache.clear();
  }
  segmentCache.set(key, segments);
  return segments;
}

/**
 * Expects `rockHash` (from `ROCK_GEOMETRY_GLSL`). `rockVein` returns the
 * distance from rock-local `p` to the nearest cell boundary, in rock-local
 * units, and the brightness share of that boundary.
 */
export const ROCK_VEIN_GLSL = `
vec2 rockVeinSite(uint seed, int i, int count) {
  float angle = (float(i) + 0.15 + 0.7 * rockHash(seed, uint(${SITE_SALT} + i * 2))) / float(count) * 6.28318530718;
  float radius = 0.18 + 0.72 * sqrt(rockHash(seed, uint(${SITE_SALT} + i * 2 + 1)));
  return vec2(cos(angle), sin(angle)) * radius;
}
vec2 rockVein(vec2 p, uint seed, int count) {
  float best = 1e9;
  float second = 1e9;
  int a = 0;
  int b = 0;
  vec2 pa = vec2(0.0);
  vec2 pb = vec2(0.0);
  for (int i = 0; i < ${ROCK_VEIN_MAX_SITES}; i++) {
    if (i >= count) { break; }
    vec2 s = rockVeinSite(seed, i, count);
    vec2 d = p - s;
    float q = dot(d, d);
    if (q < best) {
      second = best; b = a; pb = pa;
      best = q; a = i; pa = s;
    } else if (q < second) {
      second = q; b = i; pb = s;
    }
  }
  vec2 axis = pb - pa;
  float len = max(length(axis), 1e-5);
  float distance = abs(dot(p - (pa + pb) * 0.5, axis / len));
  int low = min(a, b);
  int high = max(a, b);
  return vec2(distance, 0.45 + 0.55 * rockHash(seed, uint(${PAIR_SALT} + low * 11 + high)));
}
float rockFaultSpread(uint seed, vec2 p, float damage) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  vec2 fault = vec2(cos(angle), sin(angle)) * 0.85;
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(p - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
