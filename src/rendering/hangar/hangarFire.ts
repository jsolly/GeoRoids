/**
 * The test burn on the hangar's stage: each drive's plume, and the smoke it lights as that rolls
 * over the deck, both cut from the title's tile of noise (`fireNoise`). A plume leaves its bell
 * white hot, with shock diamonds standing in its core, and is torn at its edge as it opens in the
 * drive's own color. A puff of smoke is a round heap of billows, bright on the side the engines
 * are, and it thins out where it meets the deck instead of being cut off by it.
 *
 * The WebGL2 renderer shades each quad with `HANGAR_FIRE_GLSL`; the Canvas 2D twin paints
 * `plumeAt` and `smokeAt` into small pictures (`canvasHangarFire.ts`).
 */

import type { ShipModuleId } from '../../../shared/loadout';
import type { Rgb } from '../scene/shading';
import { fireNoiseAt } from '../stage/stageFire';

type Vec3 = readonly [number, number, number];

/** What a drive's plume is shaped like, in radii of its bell. */
export interface PlumeShape {
  /** How far it reaches, and how wide it stands at its far end. */
  readonly long: number;
  readonly opens: number;
  /** From one shock diamond to the next. */
  readonly gap: number;
  /** 0 a smooth jet, 1 a ragged wash. */
  readonly torn: number;
}

/** The Kestrel's is a full flame, the Torch's a needle of many diamonds, the Vane's a broad wash. */
const STOCK_PLUME: PlumeShape = { long: 9, opens: 1.45, gap: 2, torn: 0.62 };
const PLUME_SHAPES: Readonly<Partial<Record<ShipModuleId, PlumeShape>>> = {
  'engine-torch': { long: 16.5, opens: 0.42, gap: 1.6, torn: 0.2 },
  'engine-vane': { long: 5.4, opens: 2.4, gap: 1.6, torn: 1 },
};

/** The fitted drive's shape; a module that is not a drive burns as the stock one. */
export function plumeShape(id: ShipModuleId | null): PlumeShape {
  return (id === null ? undefined : PLUME_SHAPES[id]) ?? STOCK_PLUME;
}

/** An exhaust from `a`, the bell's mouth, to `b`, its tip. */
export interface HangarPlume {
  readonly kind: 'plume';
  readonly a: Vec3;
  readonly b: Vec3;
  /** The bell's, in the world. */
  readonly radius: number;
  readonly heat: number;
  readonly seed: number;
  /** Seconds: the flame runs with it. */
  readonly time: number;
  readonly shape: PlumeShape;
  readonly flame: Readonly<Rgb>;
}

/** A puff of smoke round `a`, lit from `from`. */
export interface HangarSmoke {
  readonly kind: 'smoke';
  readonly a: Vec3;
  readonly from: Vec3;
  readonly radius: number;
  /** Share of what is behind it that it hides. */
  readonly cover: number;
  readonly seed: number;
  /** How far it has rolled over, radians. */
  readonly turn: number;
  /** Height of the deck it thins out against. */
  readonly ground: number;
  /** The engines' light on it, and how much of the bay's. */
  readonly lit: Readonly<Rgb>;
  readonly ambient: number;
}

export type HangarFire = HangarPlume | HangarSmoke;

export const MAX_FIRES = 96;
/** The box a plume burns in, in bell radii: before its bell, and to each side in its widest radii. */
export const PLUME_BOX = { before: 0.5, across: 1.9 } as const;
/** And a puff's, in its own. */
export const SMOKE_BOX = 1.5;
/** The bay's own light on the smoke. */
export const SMOKE_GREY: Rgb = [0.3, 0.35, 0.41];

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** A plume's light `x` bell radii down it and `across` off its middle; returns how much it hides. */
export function plumeAt(
  x: number,
  across: number,
  { long, opens, gap, torn }: PlumeShape,
  flame: Readonly<Rgb>,
  seed: number,
  time: number,
  out: Rgb
): number {
  const s = Math.min(1, Math.max(0, x / long));
  const life = 1 - s;
  const run = time * 3 + seed;
  const roll = fireNoiseAt(0, x * 0.045 - run * 0.55, across * 0.07 + seed) - 0.5;
  const curl = fireNoiseAt(1, x * 0.085 - run * 1.1, across * 0.15 + seed * 1.7) - 0.5;
  const beat = 0.5 + 0.5 * Math.cos((x / gap - 0.5) * Math.PI * 2);
  const wide = (1 + (opens - 1) * s ** 0.7) * (1 - 0.18 * beat * life);
  const y = across + roll * torn * s * wide * 2.4;
  const q = Math.abs(y) / wide;
  const body =
    ramp(0, 0.35 + 0.6 * s, 1 - q + curl * torn * (0.4 + 2.2 * s)) *
    ramp(0, 0.4, life + curl * torn * 1.1) *
    life ** 0.6;
  const core = Math.exp(-q * q * 7) * life ** 2.6;
  const nth = Math.floor(x / gap);
  const knot =
    ramp(1.15, 0.05, Math.abs(x / gap - nth - 0.5) / 0.34 + Math.abs(y) / (0.62 * wide)) *
    Math.exp(-0.2 * Math.max(0, nth)) *
    ramp(0, 0.5, life);
  const mouth = ramp(-PLUME_BOX.before, 0.15, x);
  for (const c of [0, 1, 2] as const) {
    const own = flame[c];
    out[c] =
      mouth *
      (own * own * 0.6 * body +
        own * 0.75 * body * body * life +
        (own + (1 - own) * 0.82) * (1.25 * core + 1.3 * knot));
  }
  return mouth * Math.min(1, 0.45 * body + 0.4 * core);
}

function billow(x: number, y: number, seed: number): number {
  const broad = fireNoiseAt(0, x * 0.105 + seed * 0.731, y * 0.105 + seed * 0.417);
  const bend = (broad - 0.5) * 0.2;
  const fine = fireNoiseAt(1, x * 0.15 - seed * 0.417 + bend, y * 0.15 + seed * 0.29 - bend);
  return broad * 0.74 + fine * 0.26;
}

/**
 * A puff `x` right and `y` up of its middle, in radii, lit from (`towardX`, `towardY`): writes how
 * brightly the engines and the bay stand on it, and returns how thick it is.
 */
export function smokeAt(
  x: number,
  y: number,
  seed: number,
  towardX: number,
  towardY: number,
  out: { engines: number; bay: number }
): number {
  const here = billow(x, y, seed);
  const nearer = billow(x + towardX * 0.2, y + towardY * 0.2, seed);
  const r = Math.hypot(x, y);
  out.engines = Math.min(
    1.5,
    Math.max(0.1, 0.55 + (here - nearer) * 3.8 + 0.42 * (x * towardX + y * towardY))
  );
  out.bay = Math.max(0.15, 0.62 + 0.3 * y + (here - 0.5) * 0.9);
  return ramp(0, 0.7, 1 - r + (here - 0.5) * 1.7) * ramp(1.45, 0.75, r);
}

/** GLSL twin of `plumeAt` and `smokeAt`, over a tile of `fireNoise` in `u_noise`; premultiplied. */
export const HANGAR_FIRE_GLSL = `
uniform sampler2D u_noise;
/** look: heat, seed, seconds, how wide its far end stands. gap: from diamond to diamond. */
vec4 plume(vec2 at, float long_, vec4 look, vec3 flame, float gap, float torn) {
  float x = at.x;
  float s = clamp(x / long_, 0.0, 1.0);
  float life = 1.0 - s;
  float run = look.z * 3.0 + look.y;
  float roll = texture(u_noise, vec2(x * 0.045 - run * 0.55, at.y * 0.07 + look.y)).r - 0.5;
  float curl = texture(u_noise, vec2(x * 0.085 - run * 1.1, at.y * 0.15 + look.y * 1.7)).g - 0.5;
  float beat = 0.5 + 0.5 * cos((x / gap - 0.5) * 6.2831853);
  float wide = mix(1.0, look.w, pow(s, 0.7)) * (1.0 - 0.18 * beat * life);
  float y = at.y + roll * torn * s * wide * 2.4;
  float q = abs(y) / wide;
  float body = smoothstep(0.0, 0.35 + 0.6 * s, 1.0 - q + curl * torn * (0.4 + 2.2 * s))
    * smoothstep(0.0, 0.4, life + curl * torn * 1.1) * pow(life, 0.6);
  float core = exp(-q * q * 7.0) * pow(life, 2.6);
  float nth = floor(x / gap);
  float knot = (1.0 - smoothstep(0.05, 1.15, abs(x / gap - nth - 0.5) / 0.34 + abs(y) / (0.62 * wide)))
    * exp(-0.2 * max(0.0, nth)) * smoothstep(0.0, 0.5, life);
  float mouth = smoothstep(${(-PLUME_BOX.before).toFixed(2)}, 0.15, x) * look.x;
  vec3 light = flame * flame * 0.6 * body + flame * 0.75 * body * body * life
    + mix(flame, vec3(1.0), 0.82) * (1.25 * core + 1.3 * knot);
  return vec4(light, min(1.0, 0.45 * body + 0.4 * core)) * mouth;
}
float billow(vec2 p, float seed) {
  float broad = texture(u_noise, p * 0.105 + seed * vec2(0.731, 0.417)).r;
  float bend = (broad - 0.5) * 0.2;
  return broad * 0.74 + texture(u_noise, p * 0.15 + seed * vec2(-0.417, 0.29) + vec2(bend, -bend)).g * 0.26;
}
/**
 * look: how much it hides, seed, how far it has rolled. rise: how far its middle is over the deck
 * and how far a radius up the screen climbs, in radii. toward: the engines, on the screen.
 */
vec4 smoke(vec2 p, vec4 look, vec3 lit, float ambient, vec2 toward, vec2 rise) {
  mat2 roll = mat2(cos(look.z), sin(look.z), -sin(look.z), cos(look.z));
  float here = billow(roll * p, look.y);
  float nearer = billow(roll * (p + toward * 0.2), look.y);
  float r = length(p);
  float dense = smoothstep(0.0, 0.7, 1.0 - r + (here - 0.5) * 1.7) * (1.0 - smoothstep(0.75, 1.45, r))
    * smoothstep(0.0, 0.5, rise.x + p.y * rise.y) * look.x;
  float engines = clamp(0.55 + (here - nearer) * 3.8 + 0.42 * dot(p, toward), 0.1, 1.5);
  float bay = max(0.15, 0.62 + 0.3 * p.y + (here - 0.5) * 0.9);
  return vec4(lit * engines + vec3(${SMOKE_GREY.join(', ')}) * ambient * bay, 1.0) * dense;
}`;
