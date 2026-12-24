/**
 * What is painted on each crew hull, as data: plates with their tone, their coat and how
 * proud they stand, cut lines, vents, rivets, hazard bars and hull numbers, in the outline units
 * of `shipModels.ts` (x forward, y out from the spine). `shipDetail.ts` paints it into the maps
 * the hero pass samples.
 *
 * It is drawn for the size a hull flies at, about 90 pixels on a desktop and 250 on a
 * phone. So the big moves come first: each stretch of the pilot's colour is broken into three
 * or four plates of different value between near-black cuts, with a second coat (cream or gunmetal)
 * and black machinery beside it. Rivets and lettering are a bonus for a
 * phone or a crop.
 */

import type { ShipLoadout, ShipModuleId } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import type { Point2 } from './meshGeometry';

/** A coat other than the paint a plate already wears. `black` is a recess, always the darkest thing there. */
export type Coat = 'crew' | 'cream' | 'steel' | 'black' | 'amber';
export const COATS: readonly Coat[] = ['crew', 'cream', 'steel', 'black', 'amber'];

type Line = readonly [x0: number, y0: number, x1: number, y1: number];
type Rect = readonly [x0: number, y0: number, x1: number, y1: number];
export type Shape = Rect | readonly Point2[];

export interface Plate {
  readonly at: Shape;
  /** Its value against the paint under it: 1 leaves it alone. */
  readonly tone?: number;
  readonly coat?: Coat;
  /** How proud it stands, -1 (sunken) to 1; a raised plate catches light along one edge and drops shade on the other. */
  readonly lift?: number;
  /** Width of the dark cut round it; 0 for none. */
  readonly cut?: number;
  /** Paint it on one side only, port (1) or starboard (-1): a working ship is never quite symmetrical. */
  readonly side?: 1 | -1;
}

export interface Marks {
  readonly plates?: readonly Plate[];
  /** Panel cuts between plates, and hairline seams inside them. */
  readonly cuts?: readonly Line[];
  readonly seams?: readonly Line[];
  /** Louvres: black slats across a rectangle, `n` of them, stacked along the hull. */
  readonly vents?: readonly (readonly [...Rect, n: number])[];
  /** Rows of rivets, at a fixed pitch. */
  readonly rivets?: readonly Line[];
  /** Amber bars with slanted black gaps. */
  readonly hazard?: readonly Rect[];
  /** Hull numbers: where the first digit starts, the middle of the line, and its height. */
  readonly numbers?: readonly (readonly [x: number, y: number, height: number])[];
  /** Soot: centre, radius and depth. */
  readonly soot?: readonly (readonly [x: number, y: number, radius: number, depth: number])[];
}

/** Marks on the plating every fit of a kit shares. */
const HULL_MARKS: Readonly<Record<ShipKitId, Marks>> = {
  scout: {
    plates: [
      // The capsule: one long run of the pilot's colour up to a dark collar behind the nose.
      { at: [0.58, 0, 0.655, 0.2], coat: 'black', tone: 1.6 },
      // The ceramic nose and its amber warning ring.
      { at: [0.735, -0.12, 0.775, 0.12], coat: 'amber', cut: 0 },
      // A cream band round the waist, behind the cockpit.
      { at: [0.035, 0.1, 0.085, 0.24], coat: 'cream' },
    ],
    cuts: [[0.1, -0.24, 0.1, 0.24]],
    seams: [
      [-0.2, 0.11, -0.2, 0.22],
      [0.34, 0.11, 0.34, 0.2],
    ],
  },
  hauler: {
    plates: [
      // Each tower: a black engine bay, one long plate of the pilot's colour, a steel collar at the toe.
      { at: [-0.46, 0.46, -0.37, 0.93], coat: 'black' },
      { at: [0.7, 0.44, 0.755, 0.92], coat: 'steel', tone: 0.8 },
      // A cream band aft.
      { at: [-0.31, 0.46, -0.24, 0.93], coat: 'cream' },
      // The barge's walls carry the pilot's colour too, ahead of a black stern.
      { at: [-0.72, 0.3, -0.14, 0.37], coat: 'crew', tone: 0.9 },
      { at: [-0.79, -0.26, -0.72, 0.26], coat: 'black', tone: 1.4 },
      // The utility deck ahead of the cab, round its black vent.
      { at: [0.09, -0.21, 0.33, 0.21], coat: 'crew', tone: 0.92 },
      { at: [0.125, 0, 0.295, 0.13], coat: 'black' },
    ],
    cuts: [[0.612, 0.45, 0.612, 0.94]],
    seams: [
      [0.12, 0.46, 0.12, 0.93],
      [0.34, 0.46, 0.34, 0.56],
      [0.34, 0.84, 0.34, 0.93],
    ],
    vents: [[0.13, 0, 0.29, 0.165, 3]],
    hazard: [[0.63, 0.47, 0.69, 0.9]],
    soot: [[-0.78, 0, 0.2, 0.3]],
  },
};

/** Marks a fitted hull frame or drive brings with its own plating. */
const MODULE_MARKS: Readonly<Record<ShipKitId, Partial<Record<ShipModuleId, Marks>>>> = {
  scout: {
    'frame-standard': {
      // The wing is one broad plane; its trailing flap is a shade darker.
      plates: [
        {
          at: [
            [-0.51, 0.46],
            [-0.64, 0.46],
            [-0.66, 0.7],
            [-0.56, 0.7],
          ],
          tone: 0.6,
        },
      ],
      seams: [[-0.27, 0.49, -0.38, 0.7]],
      hazard: [[-0.64, 0.715, -0.45, 0.755]],
    },
    'frame-bastion': {
      plates: [{ at: [-0.6, 0.5, -0.53, 0.7], coat: 'black', tone: 1.3 }],
      cuts: [[-0.55, 0.515, 0.22, 0.515]],
      hazard: [[0.185, 0.29, 0.25, 0.51]],
    },
    'frame-gossamer': {
      cuts: [
        [-0.22, 0.27, -0.5, 0.27],
        [-0.34, 0.51, -0.54, 0.51],
      ],
    },
    'engine-standard': {
      plates: [
        // The nacelle: steel, with a cowl in the pilot's colour up to the intake.
        { at: [-0.65, 0.27, -0.58, 0.49], coat: 'black', tone: 1.6 },
        { at: [-0.42, 0.27, -0.13, 0.49], coat: 'crew', tone: 0.92 },
      ],
    },
    'engine-torch': {
      plates: [{ at: [-0.31, 0.23, -0.25, 0.5], coat: 'black' }],
      cuts: [[-0.62, 0.23, -0.62, 0.5]],
      hazard: [[-0.135, 0.24, -0.09, 0.49]],
    },
    'engine-vane': {
      plates: [
        { at: [-0.62, 0.3, -0.54, 0.46], coat: 'black' },
        { at: [-0.44, 0.3, -0.25, 0.46], coat: 'crew' },
      ],
    },
  },
  hauler: {
    'frame-standard': {
      plates: [{ at: [-0.58, 0.9, -0.52, 1.12], coat: 'black', tone: 1.4 }],
    },
    'frame-bastion': {
      cuts: [
        [-0.4, 0.9, -0.4, 1.08],
        [0.3, 0.9, 0.3, 1.08],
      ],
      hazard: [[-0.08, 0.905, -0.01, 1.075]],
    },
    'engine-standard': {
      plates: [{ at: [-0.71, 0.67, -0.61, 1], coat: 'black', tone: 1.5 }],
    },
    'engine-torch': {
      plates: [{ at: [-0.71, 0.6, -0.65, 0.97], coat: 'black' }],
      hazard: [[-0.35, 0.62, -0.3, 0.95]],
    },
    'engine-vane': {
      plates: [
        { at: [-0.7, 0.73, -0.62, 0.93], coat: 'black' },
        { at: [-0.48, 0.73, -0.42, 0.93], coat: 'crew' },
      ],
    },
  },
};

/** The marks of a hull and of the modules mounted on it, the hull's own first. */
export function shipMarks(kitId: ShipKitId, loadout: ShipLoadout): readonly Marks[] {
  const modules = MODULE_MARKS[kitId];
  return [HULL_MARKS[kitId], modules[loadout.hull], modules[loadout.engine]].filter(
    (marks) => marks !== undefined
  );
}
