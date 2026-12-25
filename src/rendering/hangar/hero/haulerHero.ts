/**
 * The Hauler as a hero model: the two-pronged hull play flies (`hullOutlines.ts`).
 * Its hull, legs, sponsons and bay tools are modelled in
 * `scripts/models/hero/hauler.py`; the lettering is laid on here, because it must
 * read the same way on both sides.
 */

import { HERO, type HeroMaterial, type Solid, type Vec3 } from './solid';
import { stencilText } from './stencil';

export const HAULER_SCALE = 0.84;

/** Where each module meets the chassis, in outline units. */
export const HAULER_MOUNT = {
  engine: [-0.63, 0.85, 0.13] as Vec3,
  sponson: [-0.3, 0.88, 0.12] as Vec3,
  laser: [0.16, 0.69, 0.285] as Vec3,
  towRig: [-0.79, 0, 0.17] as Vec3,
} as const;

/** The small lines on a prong's flat crown, that a ground crew reads from beside it. */
const CROWN_MARKS: readonly (readonly [string, Vec3, number, HeroMaterial])[] = [
  ['BAY 1', [-0.168, 0.75, 0.2764], 0.013, HERO.stencil],
  ['FUEL LINES', [-0.23, 0.75, 0.2764], 0.0085, HERO.stencil],
  ['NO STEP', [0.35, 0.665, 0.2764], 0.013, HERO.stencil],
  ['HOIST POINT', [0.08, 0.79, 0.2764], 0.0085, HERO.amber],
  ['VENT - STAND CLEAR', [-0.36, 0.665, 0.2764], 0.0075, HERO.stencil],
  ['BAY 4', [0.695, 0.72, 0.233], 0.011, HERO.slate],
];

export function haulerCore(s: Solid): void {
  s.cast('hauler-core');
  s.pair(() => {
    stencilText(s, 'GR-24', [0.272, 0.8468, 0.165], [-1, 0, 0], [0, 1, 0], 0.05, HERO.stencil);
    stencilText(
      s,
      'SERIAL 2250-9',
      [0.272, 0.8468, 0.146],
      [-1, 0, 0],
      [0, 1, 0],
      0.0085,
      HERO.stencil
    );
    for (const [text, at, height, material] of CROWN_MARKS) {
      stencilText(s, text, at, [-1, 0, 0], [0, 0, 1], height, material);
    }
  });
}
