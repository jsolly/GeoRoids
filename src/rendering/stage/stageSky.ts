/**
 * The sky behind the menu stage: nebula all the way round, so the launch flies
 * over color instead of empty dark, and one great moon with GeoRoids' contour
 * lines burning on its night side. Both are painted once, here, into plain
 * pixels; the WebGL2 renderer samples them as textures and the Canvas 2D twin
 * reads the same bytes, so the two skies are one.
 */

import { valueNoise } from '../hangar/hero/heroLight';
import { hexToRgb, type Rgb } from '../scene/shading';
import type { StageView } from './stageCamera';

/** The dome is an equirectangular map: x runs round the horizon, y from the zenith to the nadir. */
export const DOME = { width: 256, height: 128, gain: 0.4 } as const;
/** The moon's picture is square; its disc fills this share of it, the rest is its air. */
export const MOON = { size: 320, disc: 0.8 } as const;
/** Deep space, under the nebula. */
const VOID: Readonly<Rgb> = [0.002, 0.006, 0.026];

const TEAL = hexToRgb('#0F9FA8');
const BLUE = hexToRgb('#1D4ED8');
const VIOLET = hexToRgb('#8B3FE8');
const EMBER = hexToRgb('#E8622A');
const CHANNELS = [0, 1, 2] as const;

export interface StageSky {
  /** RGB bytes, `DOME.gain` at full; opaque, over nothing. */
  readonly dome: Uint8Array;
  /** Straight-alpha RGBA. */
  readonly moon: Uint8ClampedArray<ArrayBuffer>;
}

function ramp(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function layered(x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let weight = 0.5;
  let scale = 1;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * scale + i * 19, y * scale + i * 7, z * scale + i * 13) * weight;
    total += weight;
    weight *= 0.55;
    scale *= 2.05;
  }
  return sum / total;
}

/** Nebula light along the unit direction (x, y, z). */
function nebula(x: number, y: number, z: number, out: Rgb): void {
  const bend = layered(x * 1.7 + 5, y * 1.7, z * 2.4, 3) - 0.5;
  const cloud = layered(x * 2.6 + bend * 2.4, y * 2.6 + bend * 1.6, z * 4.2 + bend * 2, 5);
  const lane = layered(x * 4.4 - bend * 3 + 40, y * 4.4, z * 6.5, 4);
  const hue = layered(x * 1.3 + 60, y * 1.3 + 8, z * 1.6, 2);
  const density = ramp(0.42, 0.78, cloud) * (1 - 0.8 * ramp(0.46, 0.66, lane));
  // Thickest in a belt over the horizon; dimmer straight down, under the floor's lines.
  const belt = 0.32 + 0.68 * Math.exp(-(((z - 0.16) / 0.34) ** 2));
  const light = density * belt * 0.62 + ramp(0.3, 0.7, cloud) * 0.035;
  const violet = ramp(0.46, 0.62, hue);
  const blue = 1 - ramp(0.34, 0.48, hue);
  const hot = ramp(0.7, 0.86, cloud) * violet * 0.5;
  for (const c of CHANNELS) {
    const cool = TEAL[c] + (BLUE[c] - TEAL[c]) * blue;
    const color = cool + (VIOLET[c] - cool) * violet;
    out[c] = VOID[c] + (color + (EMBER[c] - color) * hot) * light;
  }
}

function paintDome(): Uint8Array {
  const { width, height, gain } = DOME;
  const data = new Uint8Array(width * height * 3);
  const color: Rgb = [0, 0, 0];
  for (let row = 0; row < height; row++) {
    const polar = ((row + 0.5) / height) * Math.PI;
    for (let column = 0; column < width; column++) {
      const around = ((column + 0.5) / width) * Math.PI * 2;
      const flat = Math.sin(polar);
      nebula(Math.cos(around) * flat, Math.sin(around) * flat, Math.cos(polar), color);
      for (const c of CHANNELS) {
        data[(row * width + column) * 3 + c] = Math.min(255, Math.round((color[c] / gain) * 255));
      }
    }
  }
  return data;
}

/** Where the moon's light comes from: up and left, a little behind it, as the stage's key does. */
const SUN = [-0.7, -0.6, 0.38] as const;

function paintMoon(): Uint8ClampedArray<ArrayBuffer> {
  const { size, disc } = MOON;
  const data = new Uint8ClampedArray(size * size * 4);
  const pixel = 2 / size / disc;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = ((column + 0.5) / size - 0.5) * (2 / disc);
      const y = ((row + 0.5) / size - 0.5) * (2 / disc);
      const r = Math.hypot(x, y);
      const cover = 1 - ramp(1 - pixel, 1 + pixel, r);
      const o = (row * size + column) * 4;
      // Air: a thin bright limb on the lit side, fading outward.
      const sunward = ramp(-0.5, 0.9, -(x * 0.76 + y * 0.65) / Math.max(r, 1e-4));
      const air = Math.exp(-Math.max(0, r - 1) / 0.045) * sunward * (1 - ramp(1.16, 1.25, r));
      let color: Rgb = [0.4, 0.85, 0.95];
      if (cover > 0) {
        const z = Math.sqrt(Math.max(0, 1 - Math.min(1, r * r)));
        const rough = layered(x * 3.1 + 9, y * 3.1, z * 3.1 + 4, 5);
        const height = layered(x * 1.7 + 30, y * 1.7 + 3, z * 1.7, 3);
        const tilt = layered(x * 3.1 + 9.12, y * 3.1 + 0.1, z * 3.1 + 4, 5) - rough;
        const day = ramp(-0.08, 0.75, x * SUN[0] + y * SUN[1] + z * SUN[2] + tilt * 2.2);
        const step = Math.abs(height * 15 - Math.floor(height * 15) - 0.5) * 2;
        const line = ramp(0.86, 0.97, step);
        const tone = 0.34 + 0.75 * ramp(0.3, 0.72, rough);
        const veins = line * (0.16 + 0.34 * ramp(0.42, 0.6, height)) * (1 - 0.75 * day);
        const limb = (1 - z) ** 3 * sunward;
        color = [
          tone * 0.36 * day + 0.012 + veins * 0.12 + limb * 0.35,
          tone * 0.47 * day + 0.022 + veins * 0.8 + limb * 0.75,
          tone * 0.56 * day + 0.05 + veins * 0.85 + limb * 0.85,
        ];
      }
      const halo = air * 0.42 * (1 - cover);
      for (const c of CHANNELS) {
        data[o + c] = color[c] * 255;
      }
      data[o + 3] = Math.min(1, cover + halo) * 255;
    }
  }
  return data;
}

let painted: StageSky | null = null;

/** Take the pictures a worker painted as this thread's own. */
export function keepSky(sky: StageSky): void {
  painted = sky;
}

/** Both pictures, painted on first use. */
export function stageSky(): StageSky {
  painted ??= { dome: paintDome(), moon: paintMoon() };
  return painted;
}

/** World direction of a CSS pixel's sight line, not normalized: `rays[0] + rays[1] * x + rays[2] * y`. */
export function skyRays(view: StageView): readonly [Rgb, Rgb, Rgb] {
  const f = view.lightFrame;
  const at = (row: 0 | 1 | 2): Rgb => [
    f[row] as number,
    f[3 + row] as number,
    f[6 + row] as number,
  ];
  const [right, down, back] = [at(0), at(1), at(2)];
  const { focalPx, centre } = view;
  const origin: Rgb = [0, 0, 0];
  for (const c of CHANNELS) {
    origin[c] = -back[c] - (right[c] * centre.x + down[c] * centre.y) / focalPx;
    right[c] /= focalPx;
    down[c] /= focalPx;
  }
  return [origin, right, down];
}

/** The dome along the direction (x, y, z), read between its nearest four pixels. */
export function domeAt(dome: Uint8Array, x: number, y: number, z: number, out: Rgb): void {
  const { width, height, gain } = DOME;
  const u = (((Math.atan2(y, x) / (Math.PI * 2)) % 1) + 1) % 1;
  const v = Math.acos(Math.min(1, Math.max(-1, z / Math.hypot(x, y, z)))) / Math.PI;
  const [gx, gy] = [u * width - 0.5 + width, Math.max(0, v * height - 0.5)];
  const [ix, iy] = [Math.floor(gx), Math.min(height - 1, Math.floor(gy))];
  const [fx, fy] = [gx - ix, gy - iy];
  const below = Math.min(height - 1, iy + 1);
  for (const c of CHANNELS) {
    const at = (column: number, row: number) =>
      dome[(row * width + (column % width)) * 3 + c] as number;
    const top = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
    const bottom = at(ix, below) * (1 - fx) + at(ix + 1, below) * fx;
    out[c] = ((top * (1 - fy) + bottom * fy) / 255) * gain;
  }
}
