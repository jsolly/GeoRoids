/**
 * How a ship stands on the floor. The contour floor is lit terrain, and on a plateau it is as bright
 * and as blue as a hull: so the ground and the lines on it go down round each ship, deepest under the
 * hull and gone well before a second ship's length, and the hull is the brightest thing where it
 * flies. Its own shadow lies in that shade, darker still. Behind the nozzles the engines' fire falls on
 * the ground in the pilot's colour and lifts the shade there, so the contours show in that light; an
 * idling engine throws a little of it and full thrust the most. All of it is drawn on the finished floor,
 * under every body and effect.
 *
 * Where the shades of two ships meet the deeper one counts, never both, so a close crew stands in
 * one shade; their fires add up. `poolDepth` and `poolFire` are the shapes for the Canvas 2D twin,
 * `SHIP_POOL_GLSL` for WebGL2.
 */

import type { HullRow } from './sceneFrame';
import { glslFloat, glslVec3, type Rgb } from './shading';

export const SHIP_POOL = {
  /** Hull radii from the middle out to which it is at its deepest, and where it has gone. */
  core: 0.95,
  reach: 3.5,
  /** The most of the ground's light it takes. */
  depth: 0.64,
  /**
   * What the sky still throws into it: bright ground goes down, and ground that was dark already stays
   * ground, so no ship stands in a black hole.
   */
  sky: [0.1, 0.092, 0.115] as Rgb,
} as const;

/**
 * The fire on the floor, hull radii: how far behind the middle it is brightest, how far it runs on
 * aft, forward and to each side, its light at full thrust, and the share of the shade it lifts. From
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

/** How deep the shade of `row` can be: a deploying hull brings its own in as its pieces close. */
export function poolStrength(row: HullRow): number {
  return SHIP_POOL.depth * Math.max(0, 1 - row.spread);
}

/** 0..1: how deep the shade of a hull of radius `radius` and `strength` is `far` from its middle. */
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
/** The shade left of `depth` where that much fire falls. */
export function shadeUnderFire(depth: number, fire: number): number {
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
const float FIRE_LIGHT = ${glslFloat(POOL_FIRE.light)};
const vec3 SHADE_SKY = ${glslVec3(SHIP_POOL.sky)};
float shadeUnderFire(float depth, float fire) { return depth * (1.0 - ${glslFloat(POOL_FIRE.lifts)} * min(1.0, fire)); }`;
