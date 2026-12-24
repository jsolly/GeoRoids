/**
 * The cracks damage opens through a rock: flat fractures that all run one way
 * through the body, so each crosses from face to face over its edges and rolls
 * with it. Seen along that way (`ROCK_THROUGH`) they are the cell boundaries
 * between sites jittered on a grid, of which a seeded share burns, spreading
 * from the side the rock was first struck. A fresh rock has none, so its light
 * runs only along the real edges of its faces. The WebGL2 shader measures each
 * pixel's distance to the nearest boundary (`ROCK_CRACK_GLSL`); the Canvas 2D
 * twin strokes the same boundaries as segments (`rockCrackSegments`).
 */

import { rockHash, type Vec3 } from './rockBodies';
import { ROCK_LIGHT } from './rockMinerals';
import { glslFloat, glslVec3 } from './shading';

/** Cracks reach `reach × damage` from the fault, over a front this wide (rock-local units). */
const ROCK_FAULT = { reach: 3.5, front: 0.5, inset: 0.85, haste: 0.72 } as const;
const FAULT_SALT = 190;
const SITE_SALT = 230;
const PAIR_SALT = 70_000;
/** Sites are searched over grid cells this far from the rock's centre (unit disk plus margin). */
const SITE_REACH = 1.3;

/** The body axes the fractures are laid out in: across, along, and the way they run through. */
const ROCK_ACROSS: Readonly<Vec3> = [0.6, 0.8, 0];
const ROCK_ALONG: Readonly<Vec3> = [-0.64, 0.48, 0.6];
const ROCK_THROUGH: Readonly<Vec3> = [0.48, -0.36, 0.8];
/** Fractures meet the surface about this far out. */
const CRACK_SURFACE = 0.86;

/** Body direction damage spreads from: the first blow's, or a seeded one. */
export function rockFault(seed: number, struck: Readonly<Vec3> | undefined): Readonly<Vec3> {
  if (struck) {
    return struck;
  }
  const angle = rockHash(seed, FAULT_SALT) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle), 0];
}

/** How far the cracks at body point `at` have opened: 0 beyond the front, 1 well behind it. */
export function rockFaultSpread(fault: Readonly<Vec3>, at: Readonly<Vec3>, damage: number): number {
  if (damage <= 0) {
    return 0;
  }
  const distance = Math.hypot(
    at[0] - fault[0] * ROCK_FAULT.inset,
    at[1] - fault[1] * ROCK_FAULT.inset,
    at[2] - fault[2] * ROCK_FAULT.inset
  );
  const t = Math.min(
    1,
    Math.max(0, (damage ** ROCK_FAULT.haste * ROCK_FAULT.reach - distance) / ROCK_FAULT.front)
  );
  return t * t * (3 - 2 * t);
}

/** Where fracture point (u, v) comes out of a rock, on the near (1) or far (-1) end of its way through. */
export function rockCrackPoint(u: number, v: number, end: 1 | -1): Vec3 {
  const flat = Math.min(0.99, Math.hypot(u, v) / CRACK_SURFACE);
  const w = end * CRACK_SURFACE * Math.sqrt(1 - flat * flat);
  return [0, 1, 2].map(
    (k) =>
      u * (ROCK_ACROSS[k] as number) +
      v * (ROCK_ALONG[k] as number) +
      w * (ROCK_THROUGH[k] as number)
  ) as Vec3;
}

function cellId(cx: number, cy: number): number {
  return (cx + 64) * 131 + (cy + 64);
}

const segmentCache = new Map<number, Float32Array>();

/**
 * The boundaries that open, `share` of them all, as segments in rock-local units,
 * four floats each: ax, ay, bx, by. Cached.
 */
export function rockCrackSegments(seed: number, share: number): Float32Array {
  const key = seed + share;
  const cached = segmentCache.get(key);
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
    return rockHash(seed, PAIR_SALT + Math.min(a, b) * 977 + Math.max(a, b)) < share;
  });
  if (segmentCache.size > 1024) {
    segmentCache.clear();
  }
  segmentCache.set(key, segments);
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
 * Expects `rockHash`. `rockFlat` lays a body point out in the plane the
 * fractures cross; `rockCrack` is the distance from such a point to the nearest
 * boundary and that boundary's own number: it opens where the mineral's share is over it.
 */
export const ROCK_CRACK_GLSL = `
const vec3 ROCK_THROUGH = ${glslVec3(ROCK_THROUGH)};
vec2 rockFlat(vec3 at) {
  return vec2(dot(at, ${glslVec3(ROCK_ACROSS)}), dot(at, ${glslVec3(ROCK_ALONG)}));
}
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
  return vec2(d, rockHash(seed, pair));
}
float rockFaultSpread(uint seed, vec3 at, float damage, vec3 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  vec3 fault = (dot(struck, struck) > 0.0 ? struck : vec3(cos(angle), sin(angle), 0.0)) * ${glslFloat(ROCK_FAULT.inset)};
  float t = clamp((pow(damage, ${glslFloat(ROCK_FAULT.haste)}) * ${glslFloat(ROCK_FAULT.reach)} - length(at - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
