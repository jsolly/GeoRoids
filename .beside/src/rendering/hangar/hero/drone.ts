/**
 * The bay's service drone: a ducted flyer with a camera eye and a folded
 * manipulator, about a hand's breadth beside the ship. It is built round the
 * origin facing +x and flown by the stage.
 */

import { HERO, type Solid, type Vec3 } from './solid';

const { steel, mech, carbon, bone, amber, copper, lens, light, rubber } = HERO;
const FORE: Vec3 = [1, 0, 0];
const UP: Vec3 = [0, 0, 1];

/** Where its lamp hangs, and its flank lights. */
export const DRONE_LAMP: Vec3 = [0.05, 0, -0.045];
export const DRONE_LIGHTS = {
  port: [-0.02, 0.135, 0.018],
  starboard: [-0.02, -0.135, 0.018],
} as const;

export function serviceDrone(s: Solid): void {
  s.box([0, 0, 0], [0.13, 0.085, 0.055], bone, { bevel: 0.016 });
  s.box([-0.01, 0, 0.032], [0.08, 0.055, 0.016], amber, { bevel: 0.005 });
  s.vent([-0.01, 0, 0.0405], FORE, UP, [0.05, 0.036], 5);
  s.turned(
    [0.058, 0, 0],
    FORE,
    [
      [0, 0.026],
      [0.012, 0.028],
      [0.022, 0.024],
      [0.02, 0.018],
    ],
    (band) => (band < 2 ? steel : rubber),
    { caps: [null, lens] }
  );
  s.pair(() => {
    for (const x of [-0.055, 0.045]) {
      s.rod([x * 0.6, 0.03, 0.01], [x, 0.1, 0.016], 0.007, steel);
      s.turned(
        [x, 0.108, 0.002],
        UP,
        [
          [0, 0.04],
          [0.004, 0.044],
          [0.026, 0.044],
          [0.03, 0.04],
          [0.026, 0.036],
          [0.004, 0.036],
        ],
        (band) => (band < 3 ? carbon : steel)
      );
      s.rod([x - 0.036, 0.108, 0.016], [x + 0.036, 0.108, 0.016], 0.003, steel);
      s.turned(
        [x, 0.108, 0.008],
        UP,
        [
          [0, 0.009],
          [0.018, 0.009],
          [0.022, 0.004],
        ],
        mech
      );
    }
    s.box([-0.02, 0.135, 0.018], [0.012, 0.008, 0.008], light, { bevel: 0.002 });
  });
  // The lamp and a folded manipulator under the belly.
  s.turned(
    [0.05, 0, -0.024],
    [0.25, 0, -1],
    [
      [0, 0.014],
      [0.012, 0.018],
      [0.02, 0.018],
      [0.018, 0.013],
    ],
    mech,
    { caps: [null, HERO.lamp] }
  );
  s.pipe(
    [
      [-0.03, 0, -0.026],
      [-0.055, 0, -0.06],
      [-0.01, 0, -0.078],
      [0.03, 0, -0.064],
    ],
    0.006,
    copper
  );
  s.box([0.036, 0, -0.062], [0.018, 0.02, 0.008], steel, { bevel: 0.002 });
  s.rod([-0.05, 0.02, 0.03], [-0.08, 0.026, 0.09], 0.002, steel);
}
