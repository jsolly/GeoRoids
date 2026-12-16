/**
 * What the hangar stage adds on top of play's shading model (art canon, "Menu
 * stage": the same key, fill and rim, emissive trims in the identity colors).
 * Every facet is first lit by play's `shadeFacet`; the stage then adds a cool
 * kicker from the upper right so the hull's far edge separates from the dark
 * bay, a slow band of light that sweeps across the model, the fresnel glow of
 * a module under the pointer, and the white-hot flash of a module seating.
 *
 * `stageLight` and `STAGE_LIGHT_GLSL` are the same expression, so the WebGL2
 * renderer and the Canvas 2D twin agree on every color.
 */

import { glslFloat, glslVec3, hexToRgb, type Rgb } from '../scene/shading';

export const STAGE_LIGHT = {
  /** Cool kicker: from the upper right, in screen axes (x right, y down). */
  kickerDirection: [0.72, -0.69] as const,
  kickerColor: hexToRgb('#7DD3FC'),
  kickerGain: 0.7,
  /** The sweep: a soft band moving across the model's world x every `sweepPeriodMs`. */
  sweepPeriodMs: 6500,
  sweepTravelMs: 1500,
  sweepWidth: 0.16,
  sweepGain: 0.42,
  sweepColor: [1, 0.97, 0.92] as Rgb,
  /** A hovered or selected module: fresnel edge glow and a faint fill in its identity color. */
  fresnelGain: 0.75,
  highlightFill: 0.08,
  flashColor: [1.7, 1.6, 1.42] as Rgb,
  flashMix: 0.72,
  /** Reflections in the pad: their brightness, and how fast they fade with depth below it. */
  reflection: 0.3,
  reflectionFalloff: 3.2,
} as const;

const CHANNELS = [0, 1, 2] as const;

/** Where the sweep band sits along world x at `now`, or far off the model between passes. */
export function sweepPhase(now: number): number {
  const t = (now % STAGE_LIGHT.sweepPeriodMs) / STAGE_LIGHT.sweepTravelMs;
  return t > 1 ? 9 : -1.6 + 3.2 * t;
}

interface StageLightInput {
  /** Unit face normal in screen axes. */
  nx: number;
  ny: number;
  nz: number;
  /** World x of the face, for the sweep. */
  worldX: number;
  sweep: number;
  gloss: number;
  identity: Readonly<Rgb>;
  highlight: number;
  flash: number;
}

/** Add the stage's light to `lit` (play's `shadeFacet` result) in place. */
export function stageLight(input: StageLightInput, lit: Rgb): Rgb {
  const planar = Math.hypot(input.nx, input.ny);
  const toward =
    planar > 1e-4
      ? Math.max(
          (input.nx / planar) * STAGE_LIGHT.kickerDirection[0] +
            (input.ny / planar) * STAGE_LIGHT.kickerDirection[1],
          0
        )
      : 0;
  const grazing = 1 - Math.max(input.nz, 0);
  const kicker = grazing ** 3 * toward * toward * STAGE_LIGHT.kickerGain;
  const d = (input.worldX - input.sweep) / STAGE_LIGHT.sweepWidth;
  const band =
    Math.exp(-d * d) * STAGE_LIGHT.sweepGain * Math.min(1, input.gloss) * Math.max(input.nz, 0.25);
  const fresnel = (1 - Math.abs(input.nz)) ** 2;
  const glow = input.highlight * (STAGE_LIGHT.highlightFill + STAGE_LIGHT.fresnelGain * fresnel);
  const flash = input.flash * STAGE_LIGHT.flashMix;
  for (const c of CHANNELS) {
    const value =
      lit[c] +
      STAGE_LIGHT.kickerColor[c] * kicker +
      STAGE_LIGHT.sweepColor[c] * band +
      input.identity[c] * glow;
    lit[c] = value + (STAGE_LIGHT.flashColor[c] - value) * flash;
  }
  return lit;
}

/** GLSL twin of `stageLight`. */
export const STAGE_LIGHT_GLSL = `
vec3 stageLight(vec3 lit, vec3 n, float worldX, float sweep, float gloss, vec3 identity,
                float highlight, float flash) {
  float planar = length(n.xy);
  float toward = planar > 1e-4
    ? max(dot(n.xy / planar, vec2(${glslFloat(STAGE_LIGHT.kickerDirection[0])}, ${glslFloat(STAGE_LIGHT.kickerDirection[1])})), 0.0)
    : 0.0;
  float grazing = 1.0 - max(n.z, 0.0);
  float kicker = grazing * grazing * grazing * toward * toward * ${glslFloat(STAGE_LIGHT.kickerGain)};
  float d = (worldX - sweep) / ${glslFloat(STAGE_LIGHT.sweepWidth)};
  float band = exp(-d * d) * ${glslFloat(STAGE_LIGHT.sweepGain)} * min(1.0, gloss) * max(n.z, 0.25);
  float fresnel = (1.0 - abs(n.z)) * (1.0 - abs(n.z));
  float glow = highlight * (${glslFloat(STAGE_LIGHT.highlightFill)} + ${glslFloat(STAGE_LIGHT.fresnelGain)} * fresnel);
  vec3 value = lit + ${glslVec3(STAGE_LIGHT.kickerColor)} * kicker
    + ${glslVec3(STAGE_LIGHT.sweepColor)} * band + identity * glow;
  return mix(value, ${glslVec3(STAGE_LIGHT.flashColor)}, flash * ${glslFloat(STAGE_LIGHT.flashMix)});
}`;
