/**
 * Fire on the menu stage: the engines' plumes and the ignition's burning gas,
 * drawn from one tile of noise. A plume tapers from the bell with shock
 * diamonds standing in its core; a puff burns white, gold, orange and red as it
 * cools and is left as smoke, lit on the side the fire is.
 *
 * The WebGL2 renderer shades each quad with `FIRE_GLSL`; the Canvas 2D twin
 * paints the same colors (`fireColor`, `plumeColor`) as gradients.
 */

import { glslFloat, glslVec3, type Rgb } from '../scene/shading';

interface FireBase {
  readonly a: readonly [number, number, number];
  /** World radius: a plume's at the bell, a puff's own. */
  readonly radius: number;
  /** 0 cold, 1 white hot. */
  readonly heat: number;
  /** Which part of the noise it burns with. */
  readonly seed: number;
  /** Seconds it has burned: the noise runs with it. */
  readonly time: number;
}

/** An exhaust plume from `a`, the bell, to `b`, its tip. */
export interface StagePlume extends FireBase {
  readonly kind: 'plume';
  readonly b: readonly [number, number, number];
  /** 0 a clean teal jet, 1 raw gold fire. */
  readonly raw: number;
}

/**
 * The body of fire a launch blows out: from the bell at `a` it opens to `radius` at `b`, one torn
 * sheet of gas that burns white at the bell and red by its far end.
 */
export interface StageBlaze extends FireBase {
  readonly kind: 'blaze';
  readonly b: readonly [number, number, number];
  /** The bell's radius, as a share of `radius`. */
  readonly bell: number;
}

/** A ball of burning gas, then smoke. */
interface StagePuff extends FireBase {
  readonly kind: 'puff';
  /** The share of what is behind it that its smoke hides. */
  readonly cover: number;
  /** Light falling on its smoke. */
  readonly lit: Readonly<Rgb>;
  /** Height of the ground it rolls over, which it thins out against. */
  readonly ground: number;
}

export type StageFire = StagePlume | StageBlaze | StagePuff;

/** Each step of a flame's cooling adds its color between two heats: red, orange, gold, white. */
const BURN: readonly {
  readonly from: number;
  readonly to: number;
  readonly color: Rgb;
}[] = [
  { from: 0.06, to: 0.36, color: [0.42, 0.04, 0.02] },
  { from: 0.22, to: 0.56, color: [0.72, 0.27, 0.02] },
  { from: 0.5, to: 0.84, color: [0.4, 0.44, 0.14] },
  { from: 0.86, to: 1.14, color: [0.1, 0.2, 0.42] },
];
/** As a fireball cools its billows crust over first, by this much, and the fire is left in the gaps. */
const COOLING = 0.42;
/** The clean jet: its sheath, the core it runs into, and the fringe where it dies. */
const JET = {
  sheath: [0.05, 0.56, 0.74] as Rgb,
  core: [0.5, 0.95, 1] as Rgb,
  fringe: [0.1, 0.16, 0.6] as Rgb,
  /** Bell radii between shock diamonds, and how fast they fade down the plume. */
  diamondGap: 2.7,
  diamondFade: 0.17,
  /** What is left of its width at the tip. */
  taper: 0.46,
} as const;
/**
 * The unburnt gas a blaze leaves its bell as: a blue cone this many bell radii long, standing shocks
 * in it, and yellow flame round it.
 */
const CONE = {
  long: 4.6,
  color: [0.2, 0.46, 1] as Rgb,
  shock: [0.75, 0.5, 0.1] as Rgb,
  gap: 1.25,
} as const;

/** The box a plume burns in, in bell radii: how far it starts before its bell, and to each side. */
export const PLUME_BOX = { before: 0.4, across: 2.4 } as const;
/** And a blaze's, in its far end's radii. */
export const BLAZE_BOX = { before: 0.06, across: 1.7 } as const;
/** The most a blaze opens for each length it runs, so one seen end-on still leaves its bell as a cone. */
const BLAZE_OPENING = 0.7;
/** What a blaze is left as when its engine lets go: firelit smoke, not a red flame. */
const BLAZE_SMOKE: Rgb = [0.13, 0.062, 0.036];
/** The heats between which a blaze is all smoke and all flame. */
const BLAZE_CATCH = { from: 0.18, to: 0.82 } as const;

function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The light of burning gas at `heat`. */
export function fireColor(heat: number): Rgb {
  const out: Rgb = [0, 0, 0];
  for (const { from, to, color } of BURN) {
    const share = ramp(from, to, heat);
    out[0] += color[0] * share;
    out[1] += color[1] * share;
    out[2] += color[2] * share;
  }
  return out;
}

export const FIRE_NOISE_SIZE = 128;
let noise: Uint8Array | null = null;

/** Take the tile a worker painted as this thread's own. */
export function keepFireNoise(painted: Uint8Array): void {
  noise = painted;
}

/** A tile of soft noise that repeats: broad billows in red, finer ones in green. */
export function fireNoise(): Uint8Array {
  if (noise) {
    return noise;
  }
  const size = FIRE_NOISE_SIZE;
  const hash = (x: number, y: number, salt: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const layer = (u: number, v: number, cells: number, salt: number) => {
    const [x, y] = [u * cells, v * cells];
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [ramp(0, 1, x - ix), ramp(0, 1, y - iy)];
    const at = (dx: number, dy: number) => hash((ix + dx) % cells, (iy + dy) % cells, salt);
    return (
      (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
    );
  };
  noise = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const broad = layer(u, v, 4, 1) * 0.55 + layer(u, v, 9, 2) * 0.29 + layer(u, v, 19, 3) * 0.16;
      const fine = layer(u, v, 11, 4) * 0.5 + layer(u, v, 23, 5) * 0.32 + layer(u, v, 41, 6) * 0.18;
      noise[(y * size + x) * 2] = Math.round(broad * 255);
      noise[(y * size + x) * 2 + 1] = Math.round(fine * 255);
    }
  }
  return noise;
}

/** The tile at (`u`, `v`), filtered and wrapped the way the GPU samples it. */
function fireNoiseAt(channel: 0 | 1, u: number, v: number): number {
  const tile = fireNoise();
  const size = FIRE_NOISE_SIZE;
  const [x, y] = [u * size - 0.5, v * size - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const at = (dx: number, dy: number) =>
    tile[((iy + dy) & (size - 1)) * size * 2 + ((ix + dx) & (size - 1)) * 2 + channel] as number;
  return (
    ((at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) +
      (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy) /
    255
  );
}

/** A plume's light `x` bell radii down it and `across` off its middle, `long` radii in all. */
export function plumeAt(
  x: number,
  across: number,
  long: number,
  raw: number,
  seed: number,
  time: number
): Rgb {
  const s = Math.min(1, Math.max(0, x / long));
  const run = time * 3.1 + seed;
  const y = across + (fireNoiseAt(0, x * 0.035 - run * 0.7, seed) - 0.5) * s * 1.5;
  const width =
    (1 + (JET.taper - 1) * s ** 0.8) * (1 + 0.16 * Math.exp(-s * 5) * Math.sin(x * 2.3));
  const q = y / width;
  const torn = fireNoiseAt(1, x * 0.045 - run * 2.3, y * 0.11 + seed * 1.7);
  const life = 1 - s;
  const mouth = ramp(-PLUME_BOX.before, 0.3, x);
  const tear = 0.35 + 0.65 * s;
  const sheath =
    Math.exp(-q * q * 1.5) *
    life ** 1.05 *
    (1 - tear + tear * ramp(0.24, 0.66, torn + life * 0.34));
  const core = Math.exp(-q * q * 7) * life ** 2.4;
  const beat = 0.5 + 0.5 * Math.cos((x / JET.diamondGap - 0.62) * Math.PI * 2);
  const waist = Math.exp(-q * q * (10 + (3.2 - 10) * beat));
  const diamond = beat ** 4 * waist * Math.exp(-x * JET.diamondFade) * ramp(0.5, 1.4, x);
  const burning = fireColor(
    sheath * 0.72 + core * 0.7 + diamond * 0.35 + (torn - 0.5) * 0.34 * sheath
  );
  const shown = ramp(0.02, 0.2, sheath);
  return [0, 1, 2].map((k) => {
    const c = k as 0 | 1 | 2;
    const jet =
      JET.sheath[c] * sheath +
      JET.fringe[c] * sheath * s * 1.6 +
      JET.core[c] * (core + diamond * 0.95);
    return (jet * (1 - raw) + burning[c] * shown * raw) * mouth;
  }) as Rgb;
}

/** A blaze's light `x` of its far radii down it and `y` off its middle, `long` radii in all; returns its cover. */
export function blazeAt(
  x: number,
  y: number,
  long: number,
  { heat, bell, seed, time }: Pick<StageBlaze, 'heat' | 'bell' | 'seed' | 'time'>,
  out: Rgb
): number {
  const s = Math.min(1, Math.max(0, x / long));
  const run = time * 1.5;
  const warp = fireNoiseAt(0, x * 0.13 - run * 0.8 + seed, y * 0.2 + seed * 0.7) - 0.5;
  const across = y + warp * 1.1 * s;
  const broad = fireNoiseAt(0, x * 0.16 - run * 1.1 - seed, across * 0.3 + seed);
  const fine = fireNoiseAt(1, x * 0.3 - run * 1.9 + seed, across * 0.52 + warp * 0.25);
  const grain = fireNoiseAt(1, x * 0.95 - run * 2.7 - seed, across * 1.35 + seed);
  const body = broad * 0.52 + fine * 0.32 + grain * 0.26 - 0.55;
  const q = across / Math.min(bell + (1 - bell) * s ** 0.75, bell + BLAZE_OPENING * Math.max(0, x));
  // Gas with no bell round it starts as a torn, rounded front, never a cut edge.
  const wide = Math.max(0, bell - 0.3);
  const deep =
    ramp(
      0,
      0.7,
      1.05 - q * q - 1.15 * s ** 4 + body * (0.6 + 2.2 * s) - 1.3 * Math.max(0, 0.9 - heat)
    ) *
    ramp(
      -BLAZE_BOX.before,
      0.05 + 1.5 * wide,
      x + (Math.min(0, body * 6 - 0.7) - q * q * 0.8) * wide
    );
  const burning = fireColor(
    heat * (1.2 - 0.74 * s - 0.42 * Math.min(1, q * q)) +
      body * (0.5 + 0.7 * s + 3 * wide) * Math.min(1, heat)
  );
  const down = x / (bell * CONE.long);
  const cone =
    (1 - ramp(0.15, 1.05, Math.abs(across) / (bell * (1 - 0.8 * Math.min(1, Math.max(0, down)))))) *
    (1 - ramp(0.5, 1, down + (fine - 0.5) * 0.4)) *
    (1 - 2 * wide);
  // The shocks bow back at their edges, so they read as beads and not bars.
  const bow = (across / bell) ** 2 * 0.45;
  const shock = (0.5 + 0.5 * Math.cos((x / (bell * CONE.gap) + bow) * Math.PI * 2)) ** 2;
  for (const k of [0, 1, 2] as const) {
    burning[k] += (CONE.color[k] + CONE.shock[k] * shock - burning[k]) * 0.85 * Math.max(0, cone);
  }
  const caught = ramp(BLAZE_CATCH.from, BLAZE_CATCH.to, heat);
  const hides = deep * ramp(0.02, 0.4, heat) * 0.85;
  for (const k of [0, 1, 2] as const) {
    out[k] = burning[k] * deep * caught + BLAZE_SMOKE[k] * hides * (1 - caught);
  }
  return hides;
}

/** A puff `x` right and `y` up of its middle, in radii: its fire, and how thick and lit it is. */
export function puffAt(
  x: number,
  y: number,
  heat: number,
  seed: number,
  time: number
): { readonly fire: Rgb; readonly dense: number; readonly shade: number } {
  const r = Math.hypot(x, y);
  const [u, v] = [seed * 0.731, seed * 0.417];
  const broad = fireNoiseAt(0, x * 0.16 + u, y * 0.16 + v + time * 0.05);
  const warp = (broad - 0.5) * 0.22;
  const fine = fireNoiseAt(1, x * 0.27 - u + warp - time * 0.04, y * 0.27 - v + warp);
  const grain = fireNoiseAt(1, x * 0.83 + v, y * 0.83 - u - time * 0.07);
  const body = broad * 0.58 + fine * 0.3 + grain * 0.2 - 0.04;
  const dense = ramp(0, 0.62, 1 - r + (body - 0.5) * 2.3) * ramp(1.55, 0.95, r);
  const crust = COOLING * (1 - ramp(0.25, 0.85, heat)) * ramp(0.4, 0.58, body);
  const burning = fireColor(heat * (0.4 + 0.72 * dense) + (0.5 - body) * 1.5 * heat - crust);
  const gain = dense * ramp(0, 0.5, heat);
  return {
    fire: [burning[0] * gain, burning[1] * gain, burning[2] * gain],
    dense,
    shade: 0.3 + 1.25 * ramp(0.3, 0.72, body) * (0.75 - 0.35 * y),
  };
}

/**
 * The share of what is behind a puff that it hides: its smoke, thinner while it still burns, and the
 * burning gas itself, which stands in front of older fire instead of adding up with it to white.
 */
export function puffCover(cover: number, heat: number): number {
  const burning = ramp(0.35, 0.8, heat);
  return Math.max(cover * (1 - 0.75 * burning), 0.8 * ramp(0.1, 0.4, heat));
}

/**
 * GLSL twin of `plumeAt`, `blazeAt` and `puffAt`, over a tile of `fireNoise` in `u_noise`. `local` runs along the segment from the
 * bell and across it, in pixels; colors come out premultiplied, with alpha hiding what is behind.
 */
export const FIRE_GLSL = `
uniform sampler2D u_noise;
vec3 fireColor(float heat) {
  return ${BURN.map(({ from, to, color }) => `${glslVec3(color)} * smoothstep(${glslFloat(from)}, ${glslFloat(to)}, heat)`).join('\n    + ')};
}
/** look: heat, seed, seconds, how raw it burns. */
vec4 plume(vec2 local, float len, float radius, vec4 look) {
  float x = local.x / radius;
  float s = clamp(local.x / max(len, 1.0), 0.0, 1.0);
  float run = look.z * 3.1 + look.y;
  float sway = texture(u_noise, vec2(x * 0.035 - run * 0.7, look.y)).r - 0.5;
  float y = local.y / radius + sway * s * 1.5;
  float width = mix(1.0, ${glslFloat(JET.taper)}, pow(s, 0.8)) * (1.0 + 0.16 * exp(-s * 5.0) * sin(x * 2.3));
  float q = y / width;
  float torn = texture(u_noise, vec2(x * 0.045 - run * 2.3, y * 0.11 + look.y * 1.7)).g;
  float life = 1.0 - s;
  float mouth = smoothstep(${glslFloat(-PLUME_BOX.before)}, 0.3, x);
  float sheath = exp(-q * q * 1.5) * pow(life, 1.05) * mix(1.0, smoothstep(0.24, 0.66, torn + life * 0.34), 0.35 + 0.65 * s);
  float core = exp(-q * q * 7.0) * pow(life, 2.4);
  float beat = 0.5 + 0.5 * cos((x / ${glslFloat(JET.diamondGap)} - 0.62) * 6.2831853);
  float waist = exp(-q * q * mix(10.0, 3.2, beat));
  float diamond = beat * beat * beat * beat * waist * exp(-x * ${glslFloat(JET.diamondFade)}) * smoothstep(0.5, 1.4, x);
  vec3 jet = ${glslVec3(JET.sheath)} * sheath + ${glslVec3(JET.fringe)} * sheath * s * 1.6
    + ${glslVec3(JET.core)} * (core + diamond * 0.95);
  vec3 raw = fireColor(sheath * 0.72 + core * 0.7 + diamond * 0.35 + (torn - 0.5) * 0.34 * sheath) * smoothstep(0.02, 0.2, sheath);
  return vec4(mix(jet, raw, look.w) * look.x * mouth, 0.0);
}
/** look: heat, seed, seconds, the bell's share of the far radius. */
vec4 blaze(vec2 at, float len, vec4 look) {
  float s = clamp(at.x / len, 0.0, 1.0);
  float run = look.z * 1.5;
  float warp = texture(u_noise, vec2(at.x * 0.13 - run * 0.8 + look.y, at.y * 0.2 + look.y * 0.7)).r - 0.5;
  float y = at.y + warp * 1.1 * s;
  float broad = texture(u_noise, vec2(at.x * 0.16 - run * 1.1 - look.y, y * 0.3 + look.y)).r;
  float fine = texture(u_noise, vec2(at.x * 0.3 - run * 1.9 + look.y, y * 0.52 + warp * 0.25)).g;
  float grain = texture(u_noise, vec2(at.x * 0.95 - run * 2.7 - look.y, y * 1.35 + look.y)).g;
  float body = broad * 0.52 + fine * 0.32 + grain * 0.26 - 0.55;
  float q = y / min(mix(look.w, 1.0, pow(s, 0.75)), look.w + ${glslFloat(BLAZE_OPENING)} * max(0.0, at.x));
  float wide = max(0.0, look.w - 0.3);
  float deep = smoothstep(0.0, 0.7, 1.05 - q * q - 1.15 * s * s * s * s + body * (0.6 + 2.2 * s) - 1.3 * max(0.0, 0.9 - look.x))
    * smoothstep(${glslFloat(-BLAZE_BOX.before)}, 0.05 + 1.5 * wide, at.x + (min(0.0, body * 6.0 - 0.7) - q * q * 0.8) * wide);
  vec3 fire = fireColor(look.x * (1.2 - 0.74 * s - 0.42 * min(1.0, q * q)) + body * (0.5 + 0.7 * s + 3.0 * wide) * min(1.0, look.x));
  float down = at.x / (look.w * ${glslFloat(CONE.long)});
  float cone = (1.0 - smoothstep(0.15, 1.05, abs(y) / (look.w * (1.0 - 0.8 * clamp(down, 0.0, 1.0)))))
    * (1.0 - smoothstep(0.5, 1.0, down + (fine - 0.5) * 0.4)) * (1.0 - 2.0 * wide);
  float shock = 0.5 + 0.5 * cos((at.x / (look.w * ${glslFloat(CONE.gap)}) + 0.45 * y * y / (look.w * look.w)) * 6.2831853);
  fire = mix(fire, ${glslVec3(CONE.color)} + ${glslVec3(CONE.shock)} * shock * shock, 0.85 * max(0.0, cone));
  float caught = smoothstep(${glslFloat(BLAZE_CATCH.from)}, ${glslFloat(BLAZE_CATCH.to)}, look.x);
  float hides = deep * smoothstep(0.02, 0.4, look.x) * 0.85;
  return vec4(fire * deep * caught + ${glslVec3(BLAZE_SMOKE)} * hides * (1.0 - caught), hides);
}
/**
 * lit: light on the smoke, then how much it hides. rise: how far the puff's middle is over the
 * ground and how far a radius up the screen climbs, in radii.
 */
vec4 puff(vec2 local, float radius, vec4 look, vec4 lit, vec2 rise) {
  vec2 p = local / radius;
  float r = length(p);
  vec2 roll = vec2(look.y * 0.731, look.y * 0.417);
  float broad = texture(u_noise, p * 0.16 + roll + vec2(0.0, look.z * 0.05)).r;
  float fine = texture(u_noise, p * 0.27 - roll + (broad - 0.5) * 0.22 - vec2(look.z * 0.04, 0.0)).g;
  float grain = texture(u_noise, p * 0.83 + vec2(roll.y, -roll.x - look.z * 0.07)).g;
  float body = broad * 0.58 + fine * 0.3 + grain * 0.2 - 0.04;
  float dense = smoothstep(0.0, 0.62, 1.0 - r + (body - 0.5) * 2.3) * smoothstep(1.55, 0.95, r)
    * smoothstep(0.0, 0.4, rise.x + p.y * rise.y);
  // The hottest gas shows through the gaps between the billows.
  float heat = look.x * (0.4 + 0.72 * dense) + (0.5 - body) * 1.5 * look.x
    - ${glslFloat(COOLING)} * (1.0 - smoothstep(0.25, 0.85, look.x)) * smoothstep(0.4, 0.58, body);
  vec3 fire = fireColor(heat) * dense * smoothstep(0.0, 0.5, look.x);
  float shade = 0.3 + 1.25 * smoothstep(0.3, 0.72, body) * (0.75 - 0.35 * p.y);
  return vec4(fire + lit.rgb * lit.a * dense * shade, dense * max(lit.a * (1.0 - 0.75 * smoothstep(0.35, 0.8, look.x)), 0.8 * smoothstep(0.1, 0.4, look.x)));
}`;
