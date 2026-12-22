/**
 * The fissure networks inside a rock, both the boundaries of Voronoi cells in
 * the rock's unit disk: the major veins between a few seeded sites, and a fine
 * crackle between sites jittered on a grid (`crackleScale` cells per unit), so
 * a rock reads as a cracked, glowing body at every size instead of a plain
 * gem. Veins glow in a pristine rock (a crystal's are its light, an ice
 * block's its frost, rubble's its embers) and burn as damage spreads them from
 * the fault where the rock was first struck (or a seeded point on its rim)
 * across the body. The WebGL2 rock shader measures each pixel's distance to
 * the nearest cell boundary with `ROCK_VEIN_GLSL`; the Canvas 2D twin strokes
 * the same boundaries as segments (`rockVeinSegments`, `rockCrackleSegments`),
 * so both backends draw one network.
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
/** Salt of a network's seeded turn: sites start from a different angle in every rock. */
const SITE_TURN_SALT = 178;
/**
 * Sites lie on a jittered golden-angle (Vogel) spiral: one near the heart and
 * the rest spread evenly but irregularly out to `reach`, so the cells read as
 * cracked stone, never as spokes round the centre.
 */
const ROCK_VEIN_SPIRAL = { angle: 2.399963229728653, jitter: 0.9, reach: 0.95 } as const;
const FAULT_SALT = 190;
const PAIR_SALT = 200;
const CRACKLE_SALT = 230;
const CRACKLE_PAIR_SALT = 70_000;
/** Crackle sites are searched over grid cells this far from the rock's centre (unit disk plus margin). */
const CRACKLE_REACH = 1.25;

/** Writes site `i` of `count` (rock-local, unit disk) into `out`. */
function rockVeinSite(seed: number, i: number, count: number, out: [number, number]): void {
  const angle =
    i * ROCK_VEIN_SPIRAL.angle +
    rockHash(seed, SITE_TURN_SALT) * Math.PI * 2 +
    (rockHash(seed, SITE_SALT + i * 2) - 0.5) * ROCK_VEIN_SPIRAL.jitter;
  const radius =
    ROCK_VEIN_SPIRAL.reach *
    Math.sqrt((i + 0.3 + 0.4 * rockHash(seed, SITE_SALT + i * 2 + 1)) / count);
  out[0] = Math.cos(angle) * radius;
  out[1] = Math.sin(angle) * radius;
}

/**
 * Where damage fissures first open: just inside the rim where the rock was
 * first struck, when (faultX, faultY) is that rock-local unit direction, or a
 * seeded point on the rim for a rock nobody has hit in view.
 */
function rockFault(seed: number, faultX: number, faultY: number, out: [number, number]): void {
  if (faultX !== 0 || faultY !== 0) {
    out[0] = faultX * 0.85;
    out[1] = faultY * 0.85;
    return;
  }
  const angle = rockHash(seed, FAULT_SALT) * Math.PI * 2;
  out[0] = Math.cos(angle) * 0.85;
  out[1] = Math.sin(angle) * 0.85;
}

/** Id of crackle grid cell (cx, cy): what its site and its boundaries' brightness are hashed from. */
function crackleCell(cx: number, cy: number): number {
  return (cx + 64) * 131 + (cy + 64);
}

/** Crackle site of grid cell (cx, cy) at `scale` cells per unit, in rock-local units. */
function rockCrackleSite(
  seed: number,
  cx: number,
  cy: number,
  scale: number,
  out: [number, number]
): void {
  const salt = CRACKLE_SALT + crackleCell(cx, cy) * 2;
  out[0] = (cx + 0.15 + 0.7 * rockHash(seed, salt)) / scale;
  out[1] = (cy + 0.15 + 0.7 * rockHash(seed, salt + 1)) / scale;
}

/** Brightness share of the crackle boundary between cells `a` and `b`. */
function cracklePair(seed: number, a: number, b: number): number {
  return 0.35 + 0.65 * rockHash(seed, CRACKLE_PAIR_SALT + Math.min(a, b) * 977 + Math.max(a, b));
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
export function rockFaultSpread(
  seed: number,
  faultX: number,
  faultY: number,
  x: number,
  y: number,
  damage: number
): number {
  if (damage <= 0) {
    return 0;
  }
  rockFault(seed, faultX, faultY, fault);
  const reach = damage * ROCK_FAULT.reach;
  const distance = Math.hypot(x - fault[0], y - fault[1]);
  const t = Math.min(1, Math.max(0, (reach - distance) / ROCK_FAULT.front));
  return t * t * (3 - 2 * t);
}

const fault: [number, number] = [0, 0];
const site: [number, number] = [0, 0];
const segmentCache = new Map<string, Float32Array>();

/**
 * Cell boundaries of a rock's major network as segments in rock-local units,
 * five floats each: ax, ay, bx, by, brightness share. Cached per seed and count.
 */
export function rockVeinSegments(seed: number, count: number): Float32Array {
  const key = `v${seed}:${count}`;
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
  return remember(
    key,
    cellBoundaries(xs, ys, (i, j) => rockVeinPair(seed, i, j))
  );
}

/** The fine crackle's cell boundaries, as `rockVeinSegments`; cached per seed and scale. */
export function rockCrackleSegments(seed: number, scale: number): Float32Array {
  const key = `c${seed}:${scale}`;
  const cached = segmentCache.get(key);
  if (cached) {
    return cached;
  }
  const xs: number[] = [];
  const ys: number[] = [];
  const ids: number[] = [];
  const cells = Math.ceil(CRACKLE_REACH * scale);
  for (let cx = -cells; cx < cells; cx++) {
    for (let cy = -cells; cy < cells; cy++) {
      rockCrackleSite(seed, cx, cy, scale, site);
      if (Math.hypot(site[0], site[1]) <= CRACKLE_REACH) {
        xs.push(site[0]);
        ys.push(site[1]);
        ids.push(crackleCell(cx, cy));
      }
    }
  }
  return remember(
    key,
    cellBoundaries(xs, ys, (i, j) => cracklePair(seed, ids[i] as number, ids[j] as number))
  );
}

function remember(key: string, segments: Float32Array): Float32Array {
  if (segmentCache.size > 4096) {
    segmentCache.clear();
  }
  segmentCache.set(key, segments);
  return segments;
}

/** The Voronoi cell boundaries of sites (xs, ys) clipped to the unit disk, with a brightness per pair. */
function cellBoundaries(
  xs: readonly number[],
  ys: readonly number[],
  brightness: (i: number, j: number) => number
): Float32Array {
  const count = xs.length;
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
        out.push(mx + dx * t0, my + dy * t0, mx + dx * t1, my + dy * t1, brightness(i, j));
      }
    }
  }
  return Float32Array.from(out);
}

/**
 * Expects `rockHash` (from `ROCK_GEOMETRY_GLSL`). `rockVein` returns the
 * distance from rock-local `p` to the nearest cell boundary, in rock-local
 * units, and the brightness share of that boundary.
 */
export const ROCK_VEIN_GLSL = `
vec2 rockVeinSite(uint seed, int i, int count) {
  float angle = float(i) * ${glslFloat(ROCK_VEIN_SPIRAL.angle)} + rockHash(seed, ${SITE_TURN_SALT}u) * 6.28318530718
    + (rockHash(seed, uint(${SITE_SALT} + i * 2)) - 0.5) * ${glslFloat(ROCK_VEIN_SPIRAL.jitter)};
  float radius = ${glslFloat(ROCK_VEIN_SPIRAL.reach)} * sqrt((float(i) + 0.3 + 0.4 * rockHash(seed, uint(${SITE_SALT} + i * 2 + 1))) / float(count));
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
vec2 rockCrackle(vec2 p, uint seed, float scale) {
  vec2 cell = floor(p * scale);
  float best = 1e9;
  float second = 1e9;
  int a = 0;
  int b = 0;
  vec2 pa = vec2(0.0);
  vec2 pb = vec2(0.0);
  for (int j = 0; j < 9; j++) {
    vec2 c = cell + vec2(float(j - (j / 3) * 3 - 1), float(j / 3 - 1));
    int id = (int(c.x) + 64) * 131 + (int(c.y) + 64);
    uint salt = uint(${CRACKLE_SALT} + id * 2);
    vec2 s = (c + 0.15 + 0.7 * vec2(rockHash(seed, salt), rockHash(seed, salt + 1u))) / scale;
    vec2 d = p - s;
    float q = dot(d, d);
    if (q < best) {
      second = best; b = a; pb = pa;
      best = q; a = id; pa = s;
    } else if (q < second) {
      second = q; b = id; pb = s;
    }
  }
  vec2 axis = pb - pa;
  float len = max(length(axis), 1e-5);
  float distance = abs(dot(p - (pa + pb) * 0.5, axis / len));
  uint pair = uint(${CRACKLE_PAIR_SALT} + min(a, b) * 977 + max(a, b));
  return vec2(distance, 0.35 + 0.65 * rockHash(seed, pair));
}
float rockFaultSpread(uint seed, vec2 p, float damage, vec2 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  vec2 fault = (struck.x != 0.0 || struck.y != 0.0 ? struck : vec2(cos(angle), sin(angle))) * 0.85;
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(p - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
