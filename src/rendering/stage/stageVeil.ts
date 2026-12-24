/**
 * The bank of cloud the launch flies through. It closes over the whole frame, the stage is dropped
 * behind it in one step, and it tears open on play, so the two worlds are never in one picture.
 * `VEIL_GLSL` and `veilAt` are twins over the fire's tile of noise.
 */

import { glslFloat, glslVec3, type Rgb } from '../scene/shading';
import { fireNoiseAt } from './stageFire';

export interface StageVeil {
  /** 0 clear to 1, when no pixel shows what is behind it. */
  readonly closed: number;
  /** 0 to 1 as it tears open again. */
  readonly torn: number;
  /** The way the ship flies on screen, y down: the cloud meets it from there, and clears there first. */
  readonly along: readonly [number, number];
  /** How far the cloud has streamed past, in frame heights. */
  readonly run: number;
}

const VEIL = {
  /** How soft the cloud's torn edge is, as a share of its field. */
  soft: 0.24,
  /** The share of the field that comes from the way ahead; the rest is billows. */
  ahead: 0.42,
  deep: [0.012, 0.02, 0.058] as Rgb,
  high: [0.16, 0.2, 0.42] as Rgb,
  /** What the furnace ahead lights. */
  warm: [0.46, 0.22, 0.13] as Rgb,
  /** The light that shows through where the cloud is thin. */
  edge: [0.2, 0.3, 0.42] as Rgb,
} as const;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The veil at (`x`, `y`) from the middle of the frame, in its longer sides: writes its light, returns its cover. */
export function veilAt({ closed, torn, along, run }: StageVeil, x: number, y: number, out: Rgb) {
  const [sx, sy] = [along[0] * run, along[1] * run];
  const broad = fireNoiseAt(0, x * 0.52 + sx * 0.5, y * 0.52 + sy * 0.5);
  const fine = fireNoiseAt(1, x * 0.62 + sx * 0.8 + 0.37, y * 0.62 + sy * 0.8);
  const ahead = Math.min(1, Math.max(0, 0.5 + x * along[0] + y * along[1]));
  const billow = ramp(0.2, 0.8, broad * 0.6 + fine * 0.4);
  const field = billow * (1 - VEIL.ahead) + ahead * VEIL.ahead;
  const reach = 1 + VEIL.soft;
  const cover =
    ramp(0, VEIL.soft, field - 1 + closed * reach) *
    (1 - ramp(0, VEIL.soft, field - 1 + torn * reach));
  const lit = ramp(0.25, 0.75, fine * 0.55 + broad * 0.45);
  const thin = cover * (1 - cover) * 4;
  for (const c of [0, 1, 2] as const) {
    const high = VEIL.high[c] + (VEIL.warm[c] - VEIL.high[c]) * ahead * ahead;
    out[c] = (VEIL.deep[c] + (high - VEIL.deep[c]) * lit + VEIL.edge[c] * thin * lit) * cover;
  }
  return cover;
}

/** GLSL twin of `veilAt`; colors come out premultiplied. `veil`: closed, torn, run. */
export const VEIL_GLSL = `
uniform sampler2D u_noise;
vec4 veilAt(vec2 p, vec3 veil, vec2 along) {
  vec2 stream = along * veil.z;
  float broad = texture(u_noise, p * 0.52 + stream * 0.5).r;
  float fine = texture(u_noise, p * 0.62 + stream * 0.8 + vec2(0.37, 0.0)).g;
  float ahead = clamp(0.5 + dot(p, along), 0.0, 1.0);
  float billow = smoothstep(0.2, 0.8, broad * 0.6 + fine * 0.4);
  float field = mix(billow, ahead, ${glslFloat(VEIL.ahead)});
  float cover = smoothstep(0.0, ${glslFloat(VEIL.soft)}, field - 1.0 + veil.x * ${glslFloat(1 + VEIL.soft)})
    * (1.0 - smoothstep(0.0, ${glslFloat(VEIL.soft)}, field - 1.0 + veil.y * ${glslFloat(1 + VEIL.soft)}));
  float lit = smoothstep(0.25, 0.75, fine * 0.55 + broad * 0.45);
  float thin = cover * (1.0 - cover) * 4.0;
  vec3 high = mix(${glslVec3(VEIL.high)}, ${glslVec3(VEIL.warm)}, ahead * ahead);
  return vec4(mix(${glslVec3(VEIL.deep)}, high, lit) + ${glslVec3(VEIL.edge)} * thin * lit, 1.0) * cover;
}`;
