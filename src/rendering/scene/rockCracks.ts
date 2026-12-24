/**
 * The cracks damage opens across a rock's faces: the cell boundaries between
 * sites jittered on a grid, of which a seeded share burns, spreading from the
 * side the rock was first struck. A fresh rock has none, so its light runs only
 * along the real edges of its faces. The WebGL2 shader measures each pixel's
 * distance to the nearest boundary (`ROCK_CRACK_GLSL`); the Canvas 2D twin
 * strokes the same boundaries as segments (`rockCrackSegments`).
 */

import { rockHash } from './rockForms';
import { ROCK_LIGHT } from './rockMinerals';
import { glslFloat } from './shading';

/** Cracks reach `reach × damage` from the fault, over a front this wide (rock-local units). */
const ROCK_FAULT = { reach: 2.5, front: 0.5, inset: 0.85 } as const;
const FAULT_SALT = 190;
const SITE_SALT = 230;
const PAIR_SALT = 70_000;
/** Sites are searched over grid cells this far from the rock's centre (unit disk plus margin). */
const SITE_REACH = 1.3;

/** Rock-local direction (radians) damage spreads from: the first blow's, or a seeded one. */
export function rockFaultAngle(seed: number, struckX: number, struckY: number): number {
  return struckX !== 0 || struckY !== 0
    ? Math.atan2(struckY, struckX)
    : rockHash(seed, FAULT_SALT) * Math.PI * 2;
}

/** How far the cracks at rock-local (x, y) have opened: 0 beyond the front, 1 well behind it. */
export function rockFaultSpread(fault: number, x: number, y: number, damage: number): number {
  if (damage <= 0) {
    return 0;
  }
  const distance = Math.hypot(
    x - Math.cos(fault) * ROCK_FAULT.inset,
    y - Math.sin(fault) * ROCK_FAULT.inset
  );
  const t = Math.min(1, Math.max(0, (damage * ROCK_FAULT.reach - distance) / ROCK_FAULT.front));
  return t * t * (3 - 2 * t);
}

function cellId(cx: number, cy: number): number {
  return (cx + 64) * 131 + (cy + 64);
}

const segmentCache = new Map<number, Float32Array>();

/**
 * The burning boundaries as segments in rock-local units, four floats each:
 * ax, ay, bx, by. Cached per seed.
 */
export function rockCrackSegments(seed: number): Float32Array {
  const cached = segmentCache.get(seed);
  if (cached) {
    return cached;
  }
  const scale = ROCK_LIGHT.crackScale;
  const xs: number[] = [];
  const ys: number[] = [];
  const ids: number[] = [];
  const cells = Math.ceil(SITE_REACH * scale);
  for (let cx = -cells; cx < cells; cx++) {
    for (let cy = -cells; cy < cells; cy++) {
      const salt = SITE_SALT + cellId(cx, cy) * 2;
      const x = (cx + 0.12 + 0.76 * rockHash(seed, salt)) / scale;
      const y = (cy + 0.12 + 0.76 * rockHash(seed, salt + 1)) / scale;
      if (Math.hypot(x, y) <= SITE_REACH) {
        xs.push(x);
        ys.push(y);
        ids.push(cellId(cx, cy));
      }
    }
  }
  const segments = cellBoundaries(xs, ys, (i, j) => {
    const a = ids[i] as number;
    const b = ids[j] as number;
    return (
      rockHash(seed, PAIR_SALT + Math.min(a, b) * 977 + Math.max(a, b)) < ROCK_LIGHT.crackShare
    );
  });
  if (segmentCache.size > 1024) {
    segmentCache.clear();
  }
  segmentCache.set(seed, segments);
  return segments;
}

/** The Voronoi cell boundaries of sites (xs, ys) inside the unit disk, where `open` says so. */
function cellBoundaries(
  xs: readonly number[],
  ys: readonly number[],
  open: (i: number, j: number) => boolean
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
      const disc = b * b - (mx * mx + my * my - 1);
      if (disc <= 0 || !open(i, j)) {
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
        out.push(mx + dx * t0, my + dy * t0, mx + dx * t1, my + dy * t1);
      }
    }
  }
  return Float32Array.from(out);
}

/**
 * Expects `rockHash`. `rockCrack` is the distance from rock-local `p` to the
 * nearest boundary and whether that boundary burns.
 */
export const ROCK_CRACK_GLSL = `
vec2 rockCrack(vec2 p, uint seed) {
  const float scale = ${glslFloat(ROCK_LIGHT.crackScale)};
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
    uint salt = uint(${SITE_SALT} + id * 2);
    vec2 s = (c + 0.12 + 0.76 * vec2(rockHash(seed, salt), rockHash(seed, salt + 1u))) / scale;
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
  float d = abs(dot(p - (pa + pb) * 0.5, axis / max(length(axis), 1e-5)));
  uint pair = uint(${PAIR_SALT} + min(a, b) * 977 + max(a, b));
  return vec2(d, rockHash(seed, pair) < ${glslFloat(ROCK_LIGHT.crackShare)} ? 1.0 : 0.0);
}
float rockFaultSpread(uint seed, vec2 p, float damage, vec2 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  vec2 fault = (struck.x != 0.0 || struck.y != 0.0 ? struck : vec2(cos(angle), sin(angle))) * ${glslFloat(ROCK_FAULT.inset)};
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(p - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
