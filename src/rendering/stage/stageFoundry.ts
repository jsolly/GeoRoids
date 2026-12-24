/**
 * The title's landmark: a working foundry on the horizon behind the pads, the
 * place every towed rock ends up. A molten crucible stands in a ring of gold
 * arms, with stacks, a loading gantry and ore stores round it, all built with
 * the hero modeller so it takes light the way the ships do.
 *
 * Hero space: the viewer stands toward -y, and the floor is at `floor`.
 */

import type { HeroShape } from '../hangar/hero/heroShape';
import { HERO, Solid, type Vec3 } from '../hangar/hero/solid';

const UP: Vec3 = [0, 0, 1];
const EAST: Vec3 = [1, 0, 0];
const { steel, mech, copper, amber, slate, lamp, foil, hot } = HERO;

/** Where the melt lies over the floor, and how wide it is: the scene hangs its light there. */
export const FOUNDRY_MELT = { height: 0.98, radius: 0.62 } as const;

function crucible(s: Solid, z: number): void {
  const { radius: r } = FOUNDRY_MELT;
  s.turned(
    [0, 0, z],
    UP,
    [
      [0, 1.42],
      [0.05, 1.46],
      [0.14, 1.46],
      [0.18, 1.32],
      [0.3, 1.32],
      [0.34, 1.05],
    ],
    (band) => (band < 3 ? mech : slate),
    { sides: 32, caps: [null, mech] }
  );
  for (let k = 0; k < 16; k++) {
    s.within({ turn: [(k * 360) / 16 + 11, 0, 0] }, () => {
      s.box([1.33, 0, z + 0.24], [0.03, 0.26, 0.06], lamp, { bevel: 0.01 });
    });
  }
  s.turned(
    [0, 0, z + 0.3],
    UP,
    [
      [0, 0.46],
      [0.12, 0.62],
      [0.44, r + 0.12],
      [0.64, r + 0.16],
      [0.74, r + 0.13],
      [0.74, r],
      [0.68, r],
    ],
    (band) => (band === 1 ? copper : band < 4 ? mech : steel),
    { sides: 36, caps: [null, hot] }
  );
  for (const level of [0.52, 0.8]) {
    s.ring([0, 0, z + level], UP, r + 0.12, 0.03, foil, { segments: 40 });
  }
  // Ribs that let the melt's light out between them.
  for (let k = 0; k < 12; k++) {
    s.within({ turn: [k * 30 + 15, 0, 0] }, () => {
      s.box([r + 0.13, 0, z + 0.66], [0.05, 0.12, 0.42], steel, { bevel: 0.015 });
      s.box([r + 0.125, 0.17, z + 0.66], [0.02, 0.05, 0.3], hot, { bevel: 0.006 });
    });
  }
  // Four gold arms reach over the melt and hold its crown.
  for (let k = 0; k < 4; k++) {
    s.within({ turn: [k * 90 + 38, 0, 0] }, () => {
      s.pipe(
        [
          [1.62, 0, z + 0.1],
          [1.66, 0, z + 0.9],
          [1.42, 0, z + 1.6],
          [0.86, 0, z + 1.98],
          [0.46, 0, z + 2.02],
        ],
        0.085,
        foil,
        10,
        5
      );
      s.box([1.62, 0, z + 0.14], [0.44, 0.44, 0.28], mech, { bevel: 0.05 });
      s.box([1.66, 0, z + 0.92], [0.26, 0.24, 0.12], steel, { bevel: 0.03 });
      s.box([1.42, 0, z + 1.58], [0.24, 0.24, 0.12], steel, { bevel: 0.03 });
      s.box([1.76, 0, z + 0.62], [0.02, 0.07, 0.36], lamp, { bevel: 0.006 });
      s.hazard([1.855, 0, z + 0.16], [0, 1, 0], EAST, [0.4, 0.1], 7);
    });
  }
  s.ring([0, 0, z + 2.02], UP, 0.44, 0.07, foil, { segments: 32 });
  s.ring([0, 0, z + 1.96], UP, 0.36, 0.022, lamp, { segments: 32 });
}

function stack(s: Solid, at: Vec3, height: number, radius: number): void {
  s.turned(
    at,
    UP,
    [
      [0, radius * 1.5],
      [0.16, radius * 1.5],
      [0.24, radius],
      [height * 0.6, radius * 0.86],
      [height * 0.62, radius * 0.98],
      [height * 0.66, radius * 0.98],
      [height * 0.68, radius * 0.84],
      [height - 0.1, radius * 0.78],
      [height - 0.06, radius * 0.96],
      [height, radius * 0.96],
    ],
    (band) => (band < 2 ? mech : band === 4 || band === 8 ? amber : slate),
    { sides: 18, caps: [null, mech] }
  );
  for (const share of [0.3, 0.64, 0.95]) {
    s.within({ at: [at[0], at[1], at[2] + height * share] }, () => {
      s.box([0, -radius * 1.0, 0], [0.09, 0.03, 0.05], lamp, { bevel: 0.008 });
    });
  }
}

function yard(s: Solid, z: number): void {
  stack(s, [-1.5, 1.7, z], 3, 0.26);
  stack(s, [-0.86, 2.1, z], 2.3, 0.2);
  stack(s, [1.7, 1.9, z], 2.6, 0.23);
  // The loading gantry: two trussed legs and a boom out over the melt.
  s.truss([2.5, 0.5, z], [2.5, 0.5, z + 2.1], 0.16, 9, 0.026, steel);
  s.truss([3.3, 0.9, z], [2.62, 0.6, z + 2.05], 0.12, 9, 0.022, steel);
  s.truss([2.9, 0.62, z + 2.12], [0.62, 0.1, z + 2.34], 0.14, 10, 0.022, amber);
  s.box([2.5, 0.42, z + 1.86], [0.4, 0.4, 0.34], slate, { bevel: 0.04 });
  s.box([2.5, 0.21, z + 1.9], [0.3, 0.02, 0.12], lamp, { bevel: 0.01 });
  // Ore bins and sheds either side.
  for (const [x, y, w, h, material] of [
    [-2.5, 0.7, 0.9, 0.5, slate],
    [-3.3, 1.2, 0.8, 0.72, mech],
    [-2.7, 1.7, 1, 0.9, slate],
    [3.6, 0.3, 0.8, 0.42, slate],
    [4.2, 1.1, 0.9, 0.7, mech],
  ] as const) {
    s.box([x, y, z + h / 2], [w, 0.7, h], material, { bevel: 0.05 });
    s.box([x, y - 0.36, z + h * 0.62], [w * 0.7, 0.02, 0.05], lamp, { bevel: 0.008 });
    s.box([x, y, z + h + 0.02], [w * 0.5, 0.4, 0.06], steel, { bevel: 0.02 });
  }
  s.pipe(
    [
      [-1.5, 1.4, z + 0.5],
      [-1.7, 0.9, z + 0.6],
      [-1.2, 0.6, z + 0.5],
      [-0.7, 0.4, z + 0.5],
    ],
    0.07,
    copper,
    10
  );
}

/** The foundry, standing on a floor at `floor`. */
export function stageFoundry(floor: number): HeroShape {
  const s = new Solid(47);
  crucible(s, floor);
  yard(s, floor);
  return s.finish();
}
