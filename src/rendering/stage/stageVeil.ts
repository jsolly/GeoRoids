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
  soft: 0.3,
  /** The share of the field that comes from the way ahead; the rest is billows. */
  ahead: 0.42,
  deep: [0.012, 0.02, 0.058] as Rgb,
  high: [0.24, 0.3, 0.58] as Rgb,
  /** What the furnace ahead lights. */
  warm: [0.72, 0.36, 0.2] as Rgb,
  /** How far the billows curl the field over itself, as a share of the frame's longer side. */
  curl: 0.16,
  /** Turns of the noise tile, as [cos, sin], so no billow lies along the frame or its neighbour. */
  turns: [
    [0.83, 0.558],
    [0.469, -0.883],
  ] as const,
  /** Up toward the light, and how strongly a billow shades itself against it. */
  toward: [-0.013, -0.02] as const,
  relief: 3.4,
  /** The light that shows through where the cloud is thin, and burns along its torn rim. */
  edge: [0.34, 0.46, 0.62] as Rgb,
} as const;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function turned(turn: 0 | 1, x: number, y: number): [number, number] {
  const [c, s] = VEIL.turns[turn];
  return [c * x - s * y, s * x + c * y];
}

/** The veil at (`x`, `y`) from the middle of the frame, in its longer sides: writes its light, returns its cover. */
export function veilAt({ closed, torn, along, run }: StageVeil, x: number, y: number, out: Rgb) {
  const [px, py] = [x + along[0] * run, y + along[1] * run];
  const [wu, wv] = turned(0, px * 0.8, py * 0.8);
  const cx = px + (fireNoiseAt(0, wu, wv) - 0.5) * VEIL.curl;
  const cy = py + (fireNoiseAt(0, wv + 0.5, wu) - 0.5) * VEIL.curl;
  const heap = (ox: number, oy: number) => {
    const [bu, bv] = turned(0, (cx + ox) * 0.5, (cy + oy) * 0.5);
    const [fu, fv] = turned(1, (cx + ox) * 0.8, (cy + oy) * 0.8);
    return (
      fireNoiseAt(0, bu, bv) * 0.46 +
      fireNoiseAt(1, fu, fv) * 0.34 +
      fireNoiseAt(1, bv * 4.6, bu * 4.6) * 0.2
    );
  };
  const here = heap(0, 0);
  const slope = here - heap(...VEIL.toward);
  const ahead = Math.min(1, Math.max(0, 0.5 + x * along[0] + y * along[1]));
  const field = ramp(0.25, 0.75, here) * (1 - VEIL.ahead) + ahead * VEIL.ahead;
  const reach = 1 + VEIL.soft;
  const cover =
    ramp(0, VEIL.soft, field - 1 + closed * reach) *
    (1 - ramp(0, VEIL.soft, field - 1 + torn * reach));
  const lit = Math.min(1, Math.max(0, ramp(0.28, 0.78, here) + slope * VEIL.relief));
  // A torn rim burns where it faces the light, and is only thin where it faces away.
  const thin = cover * (1 - cover) * 4 * ramp(-0.02, 0.05, slope);
  for (const c of [0, 1, 2] as const) {
    const high = VEIL.high[c] + (VEIL.warm[c] - VEIL.high[c]) * ahead * ahead;
    out[c] =
      (VEIL.deep[c] + (high - VEIL.deep[c]) * lit + VEIL.edge[c] * thin * (0.25 + 0.75 * lit)) *
      cover;
  }
  return cover;
}

function glslVec2([x, y]: readonly [number, number]): string {
  return `vec2(${glslFloat(x)}, ${glslFloat(y)})`;
}

/** GLSL twin of `veilAt`; colors come out premultiplied. `veil`: closed, torn, run. */
export const VEIL_GLSL = `
uniform sampler2D u_noise;
vec2 veilTurn(vec2 turn, vec2 p) {
  return vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y);
}
float veilHeap(vec2 p) {
  vec2 b = veilTurn(${glslVec2(VEIL.turns[0])}, p * 0.5);
  return texture(u_noise, b).r * 0.46 + texture(u_noise, b.yx * 4.6).g * 0.2
    + texture(u_noise, veilTurn(${glslVec2(VEIL.turns[1])}, p * 0.8)).g * 0.34;
}
vec4 veilAt(vec2 at, vec3 veil, vec2 along) {
  vec2 p = at + along * veil.z;
  vec2 w = veilTurn(${glslVec2(VEIL.turns[0])}, p * 0.8);
  p += (vec2(texture(u_noise, w).r, texture(u_noise, w.yx + vec2(0.5, 0.0)).r) - 0.5) * ${glslFloat(VEIL.curl)};
  float here = veilHeap(p);
  float slope = here - veilHeap(p + ${glslVec2(VEIL.toward)});
  float ahead = clamp(0.5 + dot(at, along), 0.0, 1.0);
  float field = mix(smoothstep(0.25, 0.75, here), ahead, ${glslFloat(VEIL.ahead)});
  float cover = smoothstep(0.0, ${glslFloat(VEIL.soft)}, field - 1.0 + veil.x * ${glslFloat(1 + VEIL.soft)})
    * (1.0 - smoothstep(0.0, ${glslFloat(VEIL.soft)}, field - 1.0 + veil.y * ${glslFloat(1 + VEIL.soft)}));
  float lit = clamp(smoothstep(0.28, 0.78, here) + slope * ${glslFloat(VEIL.relief)}, 0.0, 1.0);
  float thin = cover * (1.0 - cover) * 4.0 * smoothstep(-0.02, 0.05, slope);
  vec3 high = mix(${glslVec3(VEIL.high)}, ${glslVec3(VEIL.warm)}, ahead * ahead);
  return vec4(mix(${glslVec3(VEIL.deep)}, high, lit) + ${glslVec3(VEIL.edge)} * thin * (0.25 + 0.75 * lit), 1.0) * cover;
}`;
