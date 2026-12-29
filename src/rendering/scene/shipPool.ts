/**
 * How a ship stands on the floor. The contour floor is lit terrain in the crew's own colours, so for
 * two ship lengths round each ship its colours go quiet: ground and lines lean toward one slate
 * tone, their relief and their brightness all but kept, and the ship is the one strong colour there.
 * The ship's shadow lies on it, the shape of the hull and thrown to one side (`HULL_SHADOW`). Behind
 * the nozzles the engines' fire falls on the ground in the pilot's colour and lifts the quiet there, so
 * the contours show in that light; an idling engine throws a little of it and full thrust the most. All
 * of it is drawn on the finished floor, under every body and effect.
 *
 * Where the calm of two ships meets the deeper one counts, never both; their fires add up.
 * `poolDepth` and `poolFire` are the shapes for the Canvas 2D twin, `SHIP_POOL_GLSL` for WebGL2.
 */

import type { HullRow } from './sceneFrame';
import { glslFloat, glslVec3, type Rgb } from './shading';

export const SHIP_POOL = {
  /** Hull radii from the middle out to which it is at its deepest, and where it has gone. */
  core: 1.3,
  reach: 4,
  /** How far the ground leans to `tone` there. */
  depth: 0.34,
  tone: [0.05, 0.085, 0.13] as Rgb,
} as const;

/**
 * A hull's shadow on the floor: its own silhouette, thrown `offset` model units from the key so it
 * reaches a fifth of the ship past it at most; how dark it is, and how far a full bank slides it.
 */
export const HULL_SHADOW = { offset: 0.24, alpha: 0.72, bankSlide: 0.3 } as const;

/**
 * The fire on the floor, hull radii: how far behind the middle it is brightest, how far it runs on
 * aft, forward and to each side, its light at full thrust, and the share of the calm it lifts. From
 * `fades` out it dies away, and it is gone where the pool ends (`SHIP_POOL.reach`): nothing is drawn beyond.
 */
const POOL_FIRE = {
  behind: 1.35,
  aft: 1.7,
  fore: 0.55,
  side: 0.92,
  light: 0.56,
  lifts: 0.55,
  fades: 1.6,
} as const;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** How deep the calm round `row` can be: a deploying hull brings its own in as its pieces close. */
export function poolStrength(row: HullRow): number {
  return SHIP_POOL.depth * Math.max(0, 1 - row.spread);
}

/** 0..1: how deep the calm of a hull of radius `radius` and `strength` is `far` from its middle. */
export function poolDepth(far: number, radius: number, strength: number): number {
  const t = clamp((far / radius - SHIP_POOL.core) / (SHIP_POOL.reach - SHIP_POOL.core));
  return strength * (1 - t * t * t * (t * (t * 6 - 15) + 10));
}

/** 0..1: the fire of `row` on the floor at an offset of (dx, dy) world units from its middle. */
export function poolFire(row: HullRow, dx: number, dy: number): number {
  const cos = Math.cos(row.angle) / row.radius;
  const sin = Math.sin(row.angle) / row.radius;
  const along = -(dx * cos + dy * sin) - POOL_FIRE.behind;
  const across = (dy * cos - dx * sin) / POOL_FIRE.side;
  const run = along / (along > 0 ? POOL_FIRE.aft : POOL_FIRE.fore);
  const t = clamp(
    (Math.hypot(dx, dy) / row.radius - POOL_FIRE.fades) / (SHIP_POOL.reach - POOL_FIRE.fades)
  );
  return Math.exp(-(run * run + across * across)) * (1 - t * t * (3 - 2 * t)) * row.fire;
}

/** The colour the fire of `row` adds to the floor for each unit of `poolFire`. */
export const POOL_FIRE_LIGHT = POOL_FIRE.light;
/** The calm left of `depth` where that much fire falls. */
export function calmUnderFire(depth: number, fire: number): number {
  return depth * (1 - POOL_FIRE.lifts * Math.min(1, fire));
}

export const SHIP_POOL_GLSL = `
float poolDepth(float far, float radius, float strength) {
  float t = clamp((far / radius - ${glslFloat(SHIP_POOL.core)}) * ${glslFloat(1 / (SHIP_POOL.reach - SHIP_POOL.core))}, 0.0, 1.0);
  return strength * (1.0 - t * t * t * (t * (t * 6.0 - 15.0) + 10.0));
}
/** offset from the hull, its radius; heading as cos, sin; how hard it burns. */
float poolFire(vec2 offset, float radius, vec3 burns) {
  vec2 p = offset / radius;
  float along = -dot(p, burns.xy) - ${glslFloat(POOL_FIRE.behind)};
  float across = (p.y * burns.x - p.x * burns.y) * ${glslFloat(1 / POOL_FIRE.side)};
  along *= along > 0.0 ? ${glslFloat(1 / POOL_FIRE.aft)} : ${glslFloat(1 / POOL_FIRE.fore)};
  return exp(-(along * along + across * across)) * (1.0 - smoothstep(${glslFloat(POOL_FIRE.fades)}, ${glslFloat(SHIP_POOL.reach)}, length(p))) * burns.z;
}
const vec3 CALM = ${glslVec3(SHIP_POOL.tone)};
const float FIRE_LIGHT = ${glslFloat(POOL_FIRE.light)};
float calmUnderFire(float depth, float fire) { return depth * (1.0 - ${glslFloat(POOL_FIRE.lifts)} * min(1.0, fire)); }`;
