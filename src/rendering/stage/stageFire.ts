/**
 * Fire on the menu stage: the engines' plumes and the smoke they roll off the
 * deck, drawn from one tile of noise. A plume only adds light, so what stands
 * behind it shows through: white at the bell, then gold, orange and red as it
 * thins, with shock diamonds standing in its core. Smoke is dark, and lit on the
 * side the fire is.
 *
 * The WebGL2 renderer shades each quad with `FIRE_GLSL`; the Canvas 2D twin
 * paints the same colors (`plumeAt`, `puffAt`) as pictures.
 */

import { glslFloat, glslVec3, type Rgb } from '../scene/shading';

interface FireBase {
  readonly a: readonly [number, number, number];
  /** World radius: a plume's at the bell, a puff's own. */
  readonly radius: number;
  /** Which part of the noise it burns with. */
  readonly seed: number;
  /** Seconds it has burned: the noise runs with it. */
  readonly time: number;
}

/** An exhaust plume from `a`, the bell, to `b`, its tip. */
export interface StagePlume extends FireBase {
  readonly kind: 'plume';
  readonly b: readonly [number, number, number];
  /** How bright it burns. */
  readonly heat: number;
  /** 0 a clean teal jet, 1 raw gold fire. */
  readonly raw: number;
}

/** A roll of smoke. */
interface StagePuff extends FireBase {
  readonly kind: 'puff';
  /** The share of what is behind it that it hides. */
  readonly cover: number;
  /** Light falling on it, and the world point it falls from. */
  readonly lit: Readonly<Rgb>;
  readonly from: readonly [number, number, number];
  /** Height of the ground it rolls over, which it thins out against. */
  readonly ground: number;
}

export type StageFire = StagePlume | StagePuff;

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
/** The clean jet: its sheath, the core it runs into, and the fringe where it dies. */
const JET = {
  sheath: [0.05, 0.56, 0.74] as Rgb,
  core: [0.5, 0.95, 1] as Rgb,
  fringe: [0.1, 0.16, 0.6] as Rgb,
  /** Bell radii between shock diamonds, and how fast they fade down the plume. */
  diamondGap: 2.7,
  diamondFade: 0.17,
  /** What is left of its width at the tip. */
  taper: 0.72,
} as const;
/**
 * Raw fire: one body, as wide as its bell from the first, that billows as it opens. Its heat at the
 * bell and how fast it cools; how much it opens by its tip; how far its big rolls and its fine curls
 * push its edge about, in its own widths; how much hotter its curls burn; and the hot light its bell
 * is full of.
 */
const RAW = {
  heat: 1.3,
  cools: 1.45,
  edge: 0.36,
  opens: 1.05,
  rolls: 1.15,
  curls: 0.6,
  churn: 0.75,
  core: [1.1, 0.95, 0.78] as Rgb,
  coreFade: 8.5,
  diamond: [1, 0.62, 0.3] as Rgb,
} as const;

/** The box a plume burns in, in bell radii: how far it starts before its bell, and to each side. */
export const PLUME_BOX = { before: 0.4, across: 2.4 } as const;
/** How a puff is lit: what reaches its far side, what its lit side adds, and how deep its billows stand. */
const SMOKE = { dark: 0.16, side: 0.62, relief: 3.4, step: 0.05 } as const;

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
export function fireNoiseAt(channel: 0 | 1, u: number, v: number): number {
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
  // Raw fire is one fat body: big rolls push its edge out and in, and hotter curls run through it.
  const open = y / (1 + RAW.opens * s ** 0.7);
  const roll = fireNoiseAt(0, x * 0.042 - run * 0.62, open * 0.13 + seed) - 0.5;
  const curl = fireNoiseAt(1, x * 0.05 - run * 0.95, open * 0.24 + seed * 2.3 + roll * 0.3) - 0.5;
  const loose = Math.min(1, s * 3.5);
  const out = Math.abs(open) + (roll * RAW.rolls + curl * RAW.curls) * loose;
  const veil = ramp(1.1, 0.35, out) * ramp(0, 0.45, life);
  const burning = fireColor(
    RAW.heat * Math.exp(-s * RAW.cools) - RAW.edge * out * out + curl * RAW.churn * loose
  );
  const white = Math.exp(-q * q * 5) * Math.exp(-s * RAW.coreFade);
  return [0, 1, 2].map((k) => {
    const c = k as 0 | 1 | 2;
    const jet =
      JET.sheath[c] * sheath +
      JET.fringe[c] * sheath * s * 1.6 +
      JET.core[c] * (core + diamond * 0.95);
    const fire = burning[c] * veil + RAW.core[c] * white + RAW.diamond[c] * diamond * 0.6;
    return (jet * (1 - raw) + fire * raw) * mouth;
  }) as Rgb;
}

/**
 * A puff `x` right and `y` up of its middle, in radii, lit from along (`toX`, `toY`): how thick it
 * is, and how much of its light it shows.
 */
export function puffAt(
  x: number,
  y: number,
  [toX, toY]: readonly [number, number],
  seed: number,
  time: number
): { readonly dense: number; readonly shade: number } {
  const [u, v] = [seed * 0.731, seed * 0.417];
  const thick = (px: number, py: number) => {
    const broad = fireNoiseAt(0, px * 0.16 + u, py * 0.16 + v + time * 0.05);
    const warp = (broad - 0.5) * 0.22;
    const fine = fireNoiseAt(1, px * 0.27 - u + warp - time * 0.04, py * 0.27 - v + warp);
    return broad * 0.62 + fine * 0.38;
  };
  const r = Math.hypot(x, y);
  const body = thick(x, y);
  const lee = thick(x + toX * SMOKE.step * 6, y + toY * SMOKE.step * 6);
  const dense = ramp(0, 0.62, 1 - r + (body - 0.5) * 2.3) * ramp(1.55, 0.95, r);
  const side = ramp(-0.9, 1.1, x * toX + y * toY);
  const relief = Math.max(0, 1 + (body - lee) * SMOKE.relief);
  return { dense, shade: SMOKE.dark + SMOKE.side * side * relief * (0.55 + body) };
}

/**
 * GLSL twin of `plumeAt` and `puffAt`, over a tile of `fireNoise` in `u_noise`. `local` runs along the segment from the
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
  float open = y / (1.0 + ${glslFloat(RAW.opens)} * pow(s, 0.7));
  float roll = texture(u_noise, vec2(x * 0.042 - run * 0.62, open * 0.13 + look.y)).r - 0.5;
  float curl = texture(u_noise, vec2(x * 0.05 - run * 0.95, open * 0.24 + look.y * 2.3 + roll * 0.3)).g - 0.5;
  float loose = min(1.0, s * 3.5);
  float out_ = abs(open) + (roll * ${glslFloat(RAW.rolls)} + curl * ${glslFloat(RAW.curls)}) * loose;
  float veil = (1.0 - smoothstep(0.35, 1.1, out_)) * smoothstep(0.0, 0.45, life);
  vec3 fire = fireColor(${glslFloat(RAW.heat)} * exp(-s * ${glslFloat(RAW.cools)}) - ${glslFloat(RAW.edge)} * out_ * out_ + curl * ${glslFloat(RAW.churn)} * loose) * veil
    + ${glslVec3(RAW.core)} * exp(-q * q * 5.0) * exp(-s * ${glslFloat(RAW.coreFade)}) + ${glslVec3(RAW.diamond)} * diamond * 0.6;
  return vec4(mix(jet, fire, look.w) * look.x * mouth, 0.0);
}
float smokeBody(vec2 p, vec4 look) {
  vec2 roll = vec2(look.y * 0.731, look.y * 0.417);
  float broad = texture(u_noise, p * 0.16 + roll + vec2(0.0, look.z * 0.05)).r;
  return broad * 0.62 + 0.38 * texture(u_noise, p * 0.27 - roll + (broad - 0.5) * 0.22 - vec2(look.z * 0.04, 0.0)).g;
}
/**
 * lit: light on the smoke, then how much it hides. toward: the way to that light on screen. rise:
 * how far the puff's middle is over the ground and how far a radius up the screen climbs, in radii.
 */
vec4 puff(vec2 local, float radius, vec4 look, vec4 lit, vec2 toward, vec2 rise) {
  vec2 p = local / radius;
  float r = length(p);
  float body = smokeBody(p, look);
  float lee = smokeBody(p + toward * ${glslFloat(SMOKE.step * 6)}, look);
  float dense = smoothstep(0.0, 0.62, 1.0 - r + (body - 0.5) * 2.3) * smoothstep(1.55, 0.95, r)
    * smoothstep(0.0, 0.4, rise.x + p.y * rise.y);
  float side = smoothstep(-0.9, 1.1, dot(p, toward));
  float relief = max(0.0, 1.0 + (body - lee) * ${glslFloat(SMOKE.relief)});
  float shade = ${glslFloat(SMOKE.dark)} + ${glslFloat(SMOKE.side)} * side * relief * (0.55 + body);
  return vec4(lit.rgb * lit.a * dense * shade, dense * lit.a);
}`;
