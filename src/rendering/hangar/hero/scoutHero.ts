/**
 * The Scout as a hero model: the delta play flies (`hullOutlines.ts`). Its hull,
 * legs and three wings are modelled in `scripts/models/hero/scout.py`; the
 * lettering is laid on here, because it must read the same way on both sides.
 */

import type { ShipModuleId } from '../../../../shared/loadout';
import { HERO, type HeroMaterial, type Solid, type Vec3 } from './solid';
import { stencilText } from './stencil';

/** Where each module meets the chassis. */
export const SCOUT_MOUNT = {
  mainEngine: [-0.665, 0, 0.09] as Vec3,
  nacelle: [-0.36, 0.36, 0.115] as Vec3,
  wing: [-0.24, 0.205, 0.045] as Vec3,
  laser: [0.07, 0.19, 0.165] as Vec3,
  scanner: [0.66, 0, 0.055] as Vec3,
} as const;

const { amber, slate, stencil } = HERO;

/** The fuselage's half width and crown height along x, as `FUSELAGE` in scout.py has it. */
type Station = readonly [x: number, half: number, top: number];
const FUSELAGE: readonly Station[] = [
  [-0.66, 0.132, 0.196],
  [-0.46, 0.166, 0.236],
  [-0.12, 0.176, 0.248],
  [0.12, 0.162, 0.236],
  [0.34, 0.132, 0.186],
  [0.54, 0.094, 0.136],
  [0.68, 0.062, 0.1],
];

/** The hull at `x`, on the same smooth curve through every station as the model's skin. */
function hullAt(x: number): { half: number; top: number } {
  const last = FUSELAGE.length - 1;
  const i = Math.max(0, Math.min(last - 1, FUSELAGE.findIndex((station) => x <= station[0]) - 1));
  const [before, a, b, after] = [i - 1, i, i + 1, i + 2].map(
    (k) => FUSELAGE[Math.min(last, Math.max(0, k))]
  ) as [Station, Station, Station, Station];
  const span = b[0] - a[0];
  const t = (x - a[0]) / span;
  const at = (k: 1 | 2) =>
    (2 * t ** 3 - 3 * t ** 2 + 1) * a[k] +
    ((t ** 3 - 2 * t ** 2 + t) * span * (b[k] - before[k])) / (b[0] - before[0]) +
    (3 * t ** 2 - 2 * t ** 3) * b[k] +
    ((t ** 3 - t ** 2) * span * (after[k] - a[k])) / (after[0] - a[0]);
  return { half: at(1), top: at(2) };
}

/** A point on the shoulder plane of the port shells, `up` it from the waist (0) to the crown (1), and the way it faces. */
function shoulderAt(x: number, up: number): { at: Vec3; out: Vec3 } {
  const { half, top } = hullAt(x);
  const h = top - 0.05;
  const [y0, z0] = [half, 0.05 + h * 0.594];
  const [y1, z1] = [half * 0.42, top];
  return { at: [x, y0 + (y1 - y0) * up, z0 + (z1 - z0) * up], out: [0, z1 - z0, y0 - y1] };
}

/** The marks on the pale lower flank: where they start, how high they stand, their size and paint. */
const LOWER_MARKS: readonly (readonly [string, number, number, number, HeroMaterial])[] = [
  ['LIFT HERE', 0.272, 0.082, 0.0075, slate],
  ['GROUND POINT', 0.5, 0.075, 0.006, slate],
  ['NO PUSH', 0.15, 0.09, 0.006, slate],
  ['DRAIN 2', 0.395, 0.062, 0.005, slate],
];

/** Paint shop marks: what a ground crew reads, from the hull number down to the smallest line. */
function lettering(s: Solid): void {
  const line = (
    text: string,
    x: number,
    up: number,
    height: number,
    material: HeroMaterial = slate
  ) => {
    const { at, out } = shoulderAt(x, up);
    const long = Math.hypot(...out);
    const lift = 0.0016 / long;
    stencilText(
      s,
      text,
      [at[0], at[1] + out[1] * lift, at[2] + out[2] * lift],
      [-1, 0, 0],
      out,
      height,
      material
    );
  };
  line('GR-07', -0.252, 0.36, 0.042, stencil);
  line('SERIAL 2250-4', -0.252, 0.27, 0.0055, stencil);
  line('VENT - STAND CLEAR', -0.07, 0.17, 0.005, stencil);
  line('HOIST POINT', -0.2, 0.74, 0.0055, amber);
  line('SURVEY CORPS', 0.03, 0.3, 0.0085, stencil);
  line('RESCUE', 0.224, 0.8, 0.0085, amber);
  line('BAY 2', 0.045, 0.58, 0.0075, stencil);
  line('CLOSE BEFORE FLIGHT', -0.022, 0.585, 0.0048, stencil);
  line('FUEL', -0.336, 0.62, 0.0075, stencil);
  line('NO STEP', 0.352, 0.5, 0.0075, stencil);
  for (const [text, x, z, height, material] of LOWER_MARKS) {
    stencilText(s, text, [x, hullAt(x).half + 0.0012, z], [-1, 0, 0], [0, 1, 0], height, material);
  }
}

export function scoutCore(s: Solid): void {
  s.cast('scout-core');
  s.pair(() => lettering(s));
}

/** The port wing with `id` fitted. */
export function scoutWing(s: Solid, id: ShipModuleId): void {
  s.cast(`scout-${id}`);
  if (id === 'frame-standard') {
    stencilText(s, '07', [-0.235, 0.395, 0.0734], [-0.61, 0.79, 0], [0, 0.022, 1], 0.044, stencil);
    stencilText(
      s,
      'NO STEP',
      [-0.36, 0.585, 0.0697],
      [-0.61, 0.79, 0],
      [0, 0.022, 1],
      0.009,
      slate
    );
    stencilText(s, 'BAY 3', [-0.135, 0.247, 0.0758], [-1, 0, 0], [0, 0.022, 1], 0.0075, stencil);
    stencilText(s, 'LIFT HERE', [-0.33, 0.47, 0.0722], [-1, 0, 0], [0, 0.022, 1], 0.0085, slate);
  } else if (id === 'frame-bastion') {
    stencilText(s, '07', [-0.13, 0.285, 0.1326], [-0.3, 0.95, 0], [0, 0, 1], 0.045, stencil);
  }
}
