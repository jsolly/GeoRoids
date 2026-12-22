/**
 * Faceted rocks are raised procedurally from their normalized outline offsets,
 * so no per-rock mesh is ever built or uploaded. Above the outline (ring 0, on
 * the floor) rise a mid ring between outline vertices, an inner ring and an
 * apex, at heights set by the rock's mineral (`rockMinerals.ts`) and lifted by
 * seeded relief. Each outline vertex i owns five facets:
 *
 * 0. outer bevel   (O i, O j, M i)
 * 1. outer bevel   (M i, O j, M j)
 * 2. shoulder      (I i, M i, I j)
 * 3. shoulder      (M i, M j, I j)
 * 4. crown         (I i, I j, apex)
 *
 * Relief only lifts points toward the viewer and never moves the outline, so a
 * rock's silhouette, and with it its drawn extent, stays exactly the normalized
 * outline. A hit may squash the form along the blow, and damage chips seeded
 * corners off the outline (`rockChip`); both only pull points inward, and the
 * outline's peak corner never chips, so the farthest point stays the hit size. `rockCorner` is the TypeScript definition the Canvas twin uses;
 * `ROCK_GEOMETRY_GLSL` is the same construction for the WebGL2 vertex shader.
 */

import { ROCK_MINERAL_GLSL, rockShape } from './rockMinerals';
import { facetHash, glslFloat } from './shading';

export const ROCK_FACETS_PER_VERTEX = 5;
/** Corner points per facet kind: [ring, vertex step (0 here, 1 next)]; ring 3 is the apex. */
const FACET_POINTS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 0],
  [1, 0],
  [2, 1],
  [1, 0],
  [1, 1],
  [2, 1],
  [2, 0],
  [2, 1],
  [3, 0],
] as const;
/** Rim weight of each ring: the silhouette catches the rim light, the apex none. */
const RING_EDGE = [1, 0.55, 0.25, 0] as const;
/** Seed offsets of the hashed relief per ring, and of the apex lean. */
const RELIEF_SALT = { mid: 16, inner: 32, apex: 48, leanX: 49, leanY: 50 } as const;
/**
 * Outline corners sit off their even spacing by up to half `jitter` of a step
 * either way (seeded per corner), so edges run long and short and the outline
 * reads as a broken rock rather than a regular polygon. Each corner keeps to its
 * own window, so the outline never folds; radii are untouched, so the drawn
 * extent stays the normalized outline.
 */
const OUTLINE_JITTER = 0.62;
const ANGLE_SALT = 64;
/** Point id of the apex; ring points are ring * 16 + outline index. */
const APEX_POINT = 48;

/** Per-rock form: everything besides the outline that places a corner. */
export interface RockForm {
  count: number;
  mineral: number;
  seed: number;
  /** 0..1: the form is pressed this share flatter along (dirX, dirY). */
  squash: number;
  dirX: number;
  dirY: number;
  /** 0..1 damage: seeded outline corners chip inward as it rises. */
  chip: number;
}

/**
 * Damage chips the silhouette. A seeded `share` of outline corners each open
 * at their own damage threshold between `from` and `from + span`, over `ramp`,
 * and sink by up to `depth` of their offset. The peak corner (offset at least
 * `peak`) never chips, so the drawn extent stays the hit size.
 */
const ROCK_CHIP = { share: 0.5, from: 0.18, span: 0.6, ramp: 0.14, depth: 0.17, peak: 0.985 };
const CHIP_SALT = 112;

/** Seeded 0..1 value; `ROCK_GEOMETRY_GLSL`'s `rockHash` is the same number. */
export function rockHash(seed: number, salt: number): number {
  return facetHash(seed, salt) / 4294967296;
}

/**
 * Finely faceted rocks (at least this many outline vertices) keep half as many
 * crown points: pairs of inner points merge, so the crown stays a few broad
 * wedges instead of a pinwheel of slivers. Facets between a merged pair have
 * no area and draw nothing.
 */
const CROWN_MERGE_FROM = 10;

/** Ring and outline index of a facet corner: the identity seams are hashed from. */
export function rockPoint(count: number, facet: number, corner: number): number {
  const i = Math.floor(facet / ROCK_FACETS_PER_VERTEX);
  const kind = facet % ROCK_FACETS_PER_VERTEX;
  const pair = FACET_POINTS[kind * 3 + corner] as readonly [number, number];
  const ring = pair[0];
  if (ring === 3) {
    return APEX_POINT;
  }
  const k = (i + pair[1]) % count;
  return ring * 16 + (ring === 2 && count >= CROWN_MERGE_FROM ? k - (k % 2) : k);
}

/** Whether a facet collapsed to no area (between two merged crown points). */
export function rockFacetIsEmpty(count: number, facet: number): boolean {
  const a = rockPoint(count, facet, 0);
  const b = rockPoint(count, facet, 1);
  const c = rockPoint(count, facet, 2);
  return a === b || b === c || a === c;
}

/** How far damage `chip` sinks outline corner `k` (offset `offset`): 1 is untouched. */
function rockChip(seed: number, k: number, offset: number, chip: number): number {
  if (chip <= 0 || offset >= ROCK_CHIP.peak) {
    return 1;
  }
  const pick = rockHash(seed, CHIP_SALT + k);
  if (pick >= ROCK_CHIP.share) {
    return 1;
  }
  const threshold = ROCK_CHIP.from + (ROCK_CHIP.span * pick) / ROCK_CHIP.share;
  const open = Math.min(1, Math.max(0, (chip - threshold) / ROCK_CHIP.ramp));
  return 1 - ROCK_CHIP.depth * (0.55 + 0.45 * rockHash(seed, CHIP_SALT + 16 + k)) * open;
}

/** Angle, in outline steps, of outline corner `k` of a seeded rock. */
function cornerStep(seed: number, k: number): number {
  return k + OUTLINE_JITTER * (rockHash(seed, ANGLE_SALT + k) - 0.5);
}

function chippedOffset(offsets: ArrayLike<number>, at: number, form: RockForm, k: number): number {
  const offset = offsets[at + k] as number;
  return offset * rockChip(form.seed, k, offset, form.chip);
}

/** Writes x, y, z, edge of one facet corner in rock-local units (radius 1). */
export function rockCorner(
  offsets: ArrayLike<number>,
  offsetAt: number,
  form: RockForm,
  facet: number,
  corner: number,
  out: [number, number, number, number]
): [number, number, number, number] {
  const count = form.count;
  const point = rockPoint(count, facet, corner);
  const ring = point === APEX_POINT ? 3 : Math.floor(point / 16);
  const k = point - ring * 16;
  const shape = rockShape(form.mineral);
  const seed = form.seed;
  const step = (Math.PI * 2) / count;
  let x: number;
  let y: number;
  let z: number;
  if (ring === 0) {
    const radius = chippedOffset(offsets, offsetAt, form, k);
    x = Math.cos(cornerStep(seed, k) * step) * radius;
    y = Math.sin(cornerStep(seed, k) * step) * radius;
    z = 0;
  } else if (ring === 1) {
    const next = (k + 1) % count;
    const radius =
      (shape.midRadius *
        (chippedOffset(offsets, offsetAt, form, k) +
          chippedOffset(offsets, offsetAt, form, next))) /
      2;
    // Between this corner and the next, wherever their jitter put them.
    const mid = (cornerStep(seed, k) + cornerStep(seed, next) + (next === 0 ? count : 0)) / 2;
    x = Math.cos(mid * step) * radius;
    y = Math.sin(mid * step) * radius;
    z = shape.midHeight + shape.relief * (2 * rockHash(seed, RELIEF_SALT.mid + k) - 1);
  } else if (ring === 2) {
    const radius = shape.innerRadius * chippedOffset(offsets, offsetAt, form, k);
    x = Math.cos((cornerStep(seed, k) + shape.twist) * step) * radius;
    y = Math.sin((cornerStep(seed, k) + shape.twist) * step) * radius;
    z =
      shape.innerHeight +
      shape.crownRelief * (2 * rockHash(seed, RELIEF_SALT.inner + k) - 1) +
      (k % 2 === 0 ? shape.ridge : -shape.ridge);
  } else {
    x = shape.lean * (2 * rockHash(seed, RELIEF_SALT.leanX) - 1);
    y = shape.lean * (2 * rockHash(seed, RELIEF_SALT.leanY) - 1);
    z = shape.apexHeight + shape.crownRelief * (2 * rockHash(seed, RELIEF_SALT.apex) - 1);
  }
  const press = (x * form.dirX + y * form.dirY) * form.squash;
  out[0] = x - form.dirX * press;
  out[1] = y - form.dirY * press;
  out[2] = Math.max(z, 0.02);
  out[3] = RING_EDGE[ring] as number;
  return out;
}

const FACET_POINTS_GLSL = `const ivec2 FACET_POINTS[15] = ivec2[15](${FACET_POINTS.map(
  ([ring, step]) => `ivec2(${ring}, ${step})`
).join(', ')});`;

/**
 * Expects `float rockOffset(int k)`, the `facetHash` GLSL and the globals
 * `g_count`, `g_mineral`, `g_seed`, `g_squash`, `g_dir`, `g_chip` before inclusion.
 */
export const ROCK_GEOMETRY_GLSL = `
${ROCK_MINERAL_GLSL}
${FACET_POINTS_GLSL}
const float RING_EDGE[4] = float[4](${RING_EDGE.map(glslFloat).join(', ')});
float rockHash(uint seed, uint salt) {
  return float(facetHash(seed, salt)) / 4294967296.0;
}
float chippedOffset(int k) {
  float offset = rockOffset(k);
  if (g_chip <= 0.0 || offset >= ${glslFloat(ROCK_CHIP.peak)}) { return offset; }
  float pick = rockHash(g_seed, uint(${CHIP_SALT} + k));
  if (pick >= ${glslFloat(ROCK_CHIP.share)}) { return offset; }
  float threshold = ${glslFloat(ROCK_CHIP.from)} + ${glslFloat(ROCK_CHIP.span)} * pick / ${glslFloat(ROCK_CHIP.share)};
  float open = clamp((g_chip - threshold) / ${glslFloat(ROCK_CHIP.ramp)}, 0.0, 1.0);
  return offset * (1.0 - ${glslFloat(ROCK_CHIP.depth)} * (0.55 + 0.45 * rockHash(g_seed, uint(${CHIP_SALT + 16} + k))) * open);
}
float cornerStep(int k) {
  return float(k) + ${glslFloat(OUTLINE_JITTER)} * (rockHash(g_seed, uint(${ANGLE_SALT} + k)) - 0.5);
}
int rockPoint(int facet, int corner) {
  int i = facet / ${ROCK_FACETS_PER_VERTEX};
  int kind = facet - i * ${ROCK_FACETS_PER_VERTEX};
  ivec2 pair = FACET_POINTS[kind * 3 + corner];
  if (pair.x == 3) { return ${APEX_POINT}; }
  int k = (i + pair.y) % g_count;
  return pair.x * 16 + (pair.x == 2 && g_count >= ${CROWN_MERGE_FROM} ? k - k % 2 : k);
}
vec4 rockCorner(int facet, int corner) {
  int point = rockPoint(facet, corner);
  int ring = point == ${APEX_POINT} ? 3 : point / 16;
  int k = point - ring * 16;
  int m = g_mineral;
  float step = 6.28318530718 / float(g_count);
  vec3 p;
  if (ring == 0) {
    float radius = chippedOffset(k);
    float a = cornerStep(k) * step;
    p = vec3(cos(a) * radius, sin(a) * radius, 0.0);
  } else if (ring == 1) {
    int next = (k + 1) % g_count;
    float radius = SHAPE_MID_RADIUS[m] * (chippedOffset(k) + chippedOffset(next)) * 0.5;
    float a = (cornerStep(k) + cornerStep(next) + (next == 0 ? float(g_count) : 0.0)) * 0.5 * step;
    p = vec3(cos(a) * radius, sin(a) * radius,
             SHAPE_MID_HEIGHT[m] + SHAPE_RELIEF[m] * (2.0 * rockHash(g_seed, uint(${RELIEF_SALT.mid} + k)) - 1.0));
  } else if (ring == 2) {
    float radius = SHAPE_INNER_RADIUS[m] * chippedOffset(k);
    float a = (cornerStep(k) + SHAPE_TWIST[m]) * step;
    p = vec3(cos(a) * radius, sin(a) * radius,
             SHAPE_INNER_HEIGHT[m] + SHAPE_CROWN_RELIEF[m] * (2.0 * rockHash(g_seed, uint(${RELIEF_SALT.inner} + k)) - 1.0)
             + (k % 2 == 0 ? SHAPE_RIDGE[m] : -SHAPE_RIDGE[m]));
  } else {
    p = vec3(SHAPE_LEAN[m] * (2.0 * rockHash(g_seed, ${RELIEF_SALT.leanX}u) - 1.0),
             SHAPE_LEAN[m] * (2.0 * rockHash(g_seed, ${RELIEF_SALT.leanY}u) - 1.0),
             SHAPE_APEX_HEIGHT[m] + SHAPE_CROWN_RELIEF[m] * (2.0 * rockHash(g_seed, ${RELIEF_SALT.apex}u) - 1.0));
  }
  float press = dot(p.xy, g_dir) * g_squash;
  p.xy -= g_dir * press;
  return vec4(p.xy, max(p.z, 0.02), RING_EDGE[ring]);
}`;
