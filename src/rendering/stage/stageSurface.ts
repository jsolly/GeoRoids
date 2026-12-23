/**
 * What the menu stage's close camera adds to play's facet lighting on solid models. Both
 * backends add these terms to the same `shadeFacet` result: the WebGL2 stage per pixel, the
 * Canvas 2D twin once at each facet's middle.
 */

import { glslFloat, glslVec3, type Rgb } from '../scene/shading';

/**
 * The hangar's lights as a polished hull mirrors them, in the light frame (x right, y down, z
 * toward the viewer): two long strip lamps overhead, and a cool glow off the roof.
 */
const SHEEN = {
  lampColor: [0.86, 0.97, 1] as Rgb,
  roofColor: [0.16, 0.3, 0.42] as Rgb,
  /** Height (against y) and half width of each lamp in the mirrored direction. */
  lamps: [
    { at: 0.38, width: 0.05, gain: 0.5 },
    { at: 0.74, width: 0.085, gain: 0.3 },
  ],
  /** Mirror strength facing the viewer, and what a grazing face adds. */
  facing: 0.3,
  grazing: 0.7,
} as const;

/** The hull's underside falls into its own shade: full below `from`, gone above `to` (model z). */
const UNDERSIDE = { from: -0.2, to: 0.06, floor: 0.42 } as const;

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Add the hangar's reflection to `color`, a face with unit normal `n` seen along `v` (unit,
 * toward the viewer), both in the light frame.
 */
export function addStageSheen(color: Rgb, n: Readonly<Rgb>, v: Readonly<Rgb>, gloss: number): void {
  const facing = n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
  // Up in the mirrored direction 2(n·v)n − v; the light frame's y runs down.
  const up = v[1] - 2 * facing * n[1];
  const grazing = 1 - Math.min(1, Math.max(0, facing));
  const strength = gloss * (SHEEN.facing + SHEEN.grazing * grazing * grazing * grazing);
  let lamp = 0;
  for (const { at, width, gain } of SHEEN.lamps) {
    const d = (up - at) / width;
    lamp += gain * Math.exp(-d * d);
  }
  const roof = smoothstep(-0.1, 0.9, up);
  for (const c of [0, 1, 2] as const) {
    color[c] += strength * (lamp * SHEEN.lampColor[c] + roof * SHEEN.roofColor[c]);
  }
}

export function undersideShade(modelZ: number): number {
  return UNDERSIDE.floor + (1 - UNDERSIDE.floor) * smoothstep(UNDERSIDE.from, UNDERSIDE.to, modelZ);
}

/** How much of a mirrored hull is left at `depth` below its deck of radius `radius`. */
export function mirrorFade(depth: number, radius: number): number {
  return Math.exp((-MIRROR_FALL * Math.max(0, depth)) / radius);
}
const MIRROR_FALL = 1.5;

export const STAGE_SURFACE_GLSL = `
float mirrorFade(float depth, float radius) {
  return exp(-${glslFloat(MIRROR_FALL)} * max(0.0, depth) / radius);
}
vec3 stageSheen(vec3 n, vec3 v, float gloss) {
  float facing = dot(n, v);
  float up = v.y - 2.0 * facing * n.y;
  float grazing = 1.0 - clamp(facing, 0.0, 1.0);
  float strength = gloss * (${glslFloat(SHEEN.facing)} + ${glslFloat(SHEEN.grazing)} * grazing * grazing * grazing);
  float lamp = 0.0;
  float d;
${SHEEN.lamps
  .map(
    ({ at, width, gain }) => `  d = (up - ${glslFloat(at)}) / ${glslFloat(width)};
  lamp += ${glslFloat(gain)} * exp(-d * d);`
  )
  .join('\n')}
  float roof = smoothstep(-0.1, 0.9, up);
  return strength * (lamp * ${glslVec3(SHEEN.lampColor)} + roof * ${glslVec3(SHEEN.roofColor)});
}
float undersideShade(float modelZ) {
  return ${glslFloat(UNDERSIDE.floor)} + ${glslFloat(1 - UNDERSIDE.floor)}
    * smoothstep(${glslFloat(UNDERSIDE.from)}, ${glslFloat(UNDERSIDE.to)}, modelZ);
}`;
