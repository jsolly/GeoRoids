/**
 * The shade every ship flies in. The contour floor is lit terrain, and on a plateau it is as bright
 * and as blue as a hull: so the ground and the lines on it go down toward a dark grey round each
 * ship, deepest under the hull and gone well before a second ship's length, and the hull is the
 * brightest thing where it flies. It is drawn on the finished floor, under every body and effect.
 *
 * Where the shades of two ships meet the deeper one counts, never both, so a close crew stands in
 * one shade. `poolDepth` is the shape for the Canvas 2D twin, `SHIP_POOL_GLSL` for WebGL2.
 */

import type { HullRow } from './sceneFrame';
import { glslFloat, type Rgb } from './shading';

export const SHIP_POOL = {
  /** Hull radii from the middle out to which it is at its deepest, and where it has gone. */
  core: 0.95,
  reach: 3.5,
  /** The most of the ground's light it takes. */
  depth: 0.76,
  /** The faint grey left in its place: warm, so that blue ground turns toward grey. */
  grey: [0.03, 0.026, 0.02] as Rgb,
} as const;

/** How deep the shade of `row` can be: a deploying hull brings its own in as its pieces close. */
export function poolStrength(row: HullRow): number {
  return SHIP_POOL.depth * Math.max(0, 1 - row.spread);
}

/** 0..1: how deep the shade of a hull of radius `radius` and `strength` is `far` from its middle. */
export function poolDepth(far: number, radius: number, strength: number): number {
  const t = Math.min(
    1,
    Math.max(0, (far / radius - SHIP_POOL.core) / (SHIP_POOL.reach - SHIP_POOL.core))
  );
  return strength * (1 - t * t * t * (t * (t * 6 - 15) + 10));
}

export const SHIP_POOL_GLSL = `
float poolDepth(float far, float radius, float strength) {
  float t = clamp((far / radius - ${glslFloat(SHIP_POOL.core)}) * ${glslFloat(1 / (SHIP_POOL.reach - SHIP_POOL.core))}, 0.0, 1.0);
  return strength * (1.0 - t * t * t * (t * (t * 6.0 - 15.0) + 10.0));
}`;
