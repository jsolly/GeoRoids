/**
 * The one place the ground moves. A swell's crest leans the ground away from it (`floorSurge.ts`)
 * and pulses shove it (`floorHeave.ts`); both are gathered here into a single low-resolution field
 * of how far the ground now at each point has come. The ground under a pixel, the contour ink, the
 * rail and the light that runs along it all read that same field, so a line and the ledge it lies
 * on cannot part: nothing on the floor bends by itself.
 *
 * Two rules keep the land whole. No two points of ground ever move apart or together by more than
 * `limit` of the distance between them, so waves that meet can neither fold a line over itself nor
 * tear or shut an island, however many add up. And where the land rises and falls within a few
 * strides (a small island, a narrow neck) a wave is weaker still.
 *
 * The field needs float targets. A GL context without them, and the Canvas 2D twin, leave the
 * ground, and everything on it, at rest.
 */

import { TERRAIN } from '../../../shared/terrainConfig';
import { FLOOR_SURGE } from './floorSurge';
import { glslFloat } from './shading';

export const MOVED_GROUND = {
  /** The field is this many times smaller than the canvas along each side. */
  divisor: 8,
  /** The farthest any ground is moved (world units), for the lights that will then reach it. */
  most: 34,
  /** World units ground moves away from a crest per unit of its slope, and the most it moves so. */
  bow: 18,
  bowMost: 7,
  /** The most the field may change per world unit crossed. */
  limit: 0.42,
  /** How far out (world units) that change is looked for. */
  near: 9,
  far: 21,
  /** Land that turns over within this many world units takes only `kept` of a wave. */
  small: 42,
  kept: 0.35,
  /** How far the slopes round a point agree (0..1) where it is at its weakest, and at its fullest. */
  parted: 0.25,
  agreed: 0.75,
} as const;

/**
 * Reads the field. Expects `u_view` (centre x, y, 2 * zoom / width, -2 * zoom / height).
 * `movedAt` is how far the ground now at `world` has come, and `carried` where ground at rest
 * at `rest` now lies.
 */
export const MOVED_GROUND_GLSL = `
uniform highp sampler2D u_moved;
uniform bool u_moving;
vec2 viewUv(vec2 world) { return 0.5 + 0.5 * (world - u_view.xy) * u_view.zw; }
vec2 movedAt(vec2 world) { return u_moving ? textureLod(u_moved, viewUv(world), 0.0).rg : vec2(0.0); }
vec2 carried(vec2 rest) {
  if (!u_moving) { return rest; }
  vec2 now = rest;
  for (int i = 0; i < 6; i++) {
    vec2 next = rest + textureLod(u_moved, viewUv(now), 0.0).rg;
    vec2 off = next - now;
    now = next;
    if (dot(off, off) < 0.01) { break; }
  }
  return now;
}`;

/**
 * Adds the swells' lean to the pulses' shoves, weaker on small land. Expects `RELIEF_GLSL`, the
 * surge and heave fields, and `u_world` (view centre x, y, visible world width, height).
 */
export const GATHER_MOVED_GLSL = `
uniform highp sampler2D u_surge;
uniform highp sampler2D u_heave;
uniform bool u_heaving;
uniform highp sampler2D u_floor;
uniform vec4 u_floorMap;
uniform vec4 u_world;
vec2 slopeAt(vec2 world) {
  return sampleReliefFast(u_floor, world, u_floorMap).yz;
}
float steadyLand(vec2 world) {
  if (u_floorMap.w <= 0.0) { return 1.0; }
  const float r = ${glslFloat(MOVED_GROUND.small)};
  vec2 sum = vec2(0.0);
  // Level ground has no shape to lose.
  float all = ${glslFloat((TERRAIN.CONTOUR_INTERVAL / 400) * 4)};
  for (int i = 0; i < 6; i++) {
    float turn = float(i) * 1.0471976;
    vec2 slope = slopeAt(world + r * vec2(cos(turn), sin(turn)));
    sum += slope;
    all += length(slope);
  }
  float agreed = (length(sum) + ${glslFloat((TERRAIN.CONTOUR_INTERVAL / 400) * 4)}) / all;
  return mix(${glslFloat(MOVED_GROUND.kept)}, 1.0, smoothstep(${glslFloat(MOVED_GROUND.parted)}, ${glslFloat(MOVED_GROUND.agreed)}, agreed));
}
vec2 gatherMoved(vec2 uv) {
  vec2 span = ${glslFloat(FLOOR_SURGE.bowSpan)} / u_world.zw;
  float dx = textureLod(u_surge, uv + vec2(span.x, 0.0), 0.0).a - textureLod(u_surge, uv - vec2(span.x, 0.0), 0.0).a;
  float dy = textureLod(u_surge, uv - vec2(0.0, span.y), 0.0).a - textureLod(u_surge, uv + vec2(0.0, span.y), 0.0).a;
  vec2 bow = vec2(dx, dy) * ${glslFloat((FLOOR_SURGE.heightUnit / (FLOOR_SURGE.bowSpan * 2)) * MOVED_GROUND.bow)};
  vec2 moved = -bow / (1.0 + length(bow) / ${glslFloat(MOVED_GROUND.bowMost)});
  if (u_heaving) { moved += textureLod(u_heave, uv, 0.0).ag * vec2(${glslFloat(FLOOR_SURGE.heightUnit)}, 1.0); }
  if (dot(moved, moved) < 1e-4) { return vec2(0.0); }
  moved *= steadyLand(u_world.xy + (uv - 0.5) * vec2(u_world.z, -u_world.w));
  return moved / max(1.0, length(moved) / ${glslFloat(MOVED_GROUND.most)});
}`;

/** Holds the gathered field to `limit`. Expects `u_gathered` and `u_world`. */
export const LIMIT_MOVED_GLSL = `
uniform highp sampler2D u_gathered;
uniform vec4 u_world;
vec2 limitMoved(vec2 uv) {
  vec2 here = textureLod(u_gathered, uv, 0.0).rg;
  float change = 0.0;
  for (int i = 0; i < 8; i++) {
    float turn = float(i) * 0.7853982;
    vec2 way = vec2(cos(turn), sin(turn)) / u_world.zw;
    vec2 near = (textureLod(u_gathered, uv + way * ${glslFloat(MOVED_GROUND.near)}, 0.0).rg - here) / ${glslFloat(MOVED_GROUND.near)};
    vec2 far = (textureLod(u_gathered, uv + way * ${glslFloat(MOVED_GROUND.far)}, 0.0).rg - here) / ${glslFloat(MOVED_GROUND.far)};
    change += max(dot(near, near), dot(far, far));
  }
  // A shear shows in half the ways round, so the mean square is doubled.
  change /= ${glslFloat(4 * MOVED_GROUND.limit ** 2)};
  return here / sqrt(1.0 + change);
}`;
