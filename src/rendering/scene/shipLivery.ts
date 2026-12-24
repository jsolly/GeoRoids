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
      // The capsule, aft to fore: a steel boat tail, two plates of the pilot's colour, a cream
      // saddle beside the cockpit, a dark collar behind the nose.
      { at: [-0.62, 0.09, -0.445, 0.22], coat: 'steel', tone: 0.85, lift: 0.3 },
      { at: [-0.43, 0.105, -0.19, 0.22], tone: 0.74, lift: 0.4 },
      { at: [-0.18, 0.105, 0.08, 0.22], tone: 1.06, lift: 0.6 },
      { at: [0.125, 0.09, 0.4, 0.24], tone: 0.98, lift: 0.5 },
      { at: [0.2, 0.09, 0.27, 0.24], coat: 'cream', lift: 0.7 },
      { at: [0.42, 0.07, 0.56, 0.22], tone: 0.72, lift: 0.4 },
      { at: [0.58, 0, 0.655, 0.2], coat: 'black', tone: 1.6, lift: 0.3 },
      // The fairing along the wing root lies in shade.
      { at: [-0.66, 0.22, -0.5, 0.3], coat: 'black', lift: -0.6 },
      { at: [-0.49, 0.225, 0.1, 0.3], tone: 0.6, lift: 0.3 },
      // The ceramic nose and its amber warning ring.
      { at: [0.735, -0.12, 0.775, 0.12], coat: 'amber' },
      { at: [0.94, -0.06, 1, 0.06], coat: 'black', cut: 0 },
    ],
    cuts: [[0.1, -0.24, 0.1, 0.24]],
    seams: [
      [-0.31, 0.12, -0.31, 0.22],
      [-0.05, 0.12, -0.05, 0.22],
      [0.32, 0.12, 0.32, 0.22],
    ],
    vents: [[-0.16, 0.24, -0.02, 0.285, 4]],
    rivets: [
      [-0.4, 0.205, 0.05, 0.205],
      [-0.46, 0.285, -0.22, 0.285],
    ],
  },
  hauler: {
    plates: [
      // Each tower, aft to fore: a black engine bay, then the pilot's colour in one long run of
      // plates, darker along both shoulders, a hazard band and a steel toe.
      { at: [-0.46, 0.46, -0.37, 0.93], coat: 'black', lift: -0.5 },
      { at: [-0.35, 0.46, 0.06, 0.545], tone: 0.66, lift: 0.3 },
      { at: [-0.34, 0.545, 0.045, 0.83], coat: 'black' },
      { at: [0.08, 0.46, 0.34, 0.545], tone: 0.72, lift: 0.3 },
      { at: [0.36, 0.46, 0.6, 0.545], coat: 'black', tone: 1.8, lift: -0.4 },
      { at: [0.08, 0.845, 0.6, 0.93], tone: 0.7, lift: 0.3 },
      { at: [0.115, 0.565, 0.33, 0.835], tone: 1.06, lift: 0.6 },
      { at: [0.345, 0.565, 0.565, 0.835], tone: 0.8, lift: 0.5 },
      { at: [0.7, 0.44, 0.755, 0.92], coat: 'steel', tone: 0.8 },
      { at: [0.855, 0.5, 0.91, 0.78], coat: 'black', cut: 0 },
      // The barge's walls carry the pilot's colour too, between a black stern and the bridge.
      { at: [-0.72, 0.3, -0.45, 0.37], coat: 'crew', tone: 0.72, lift: 0.4 },
      { at: [-0.435, 0.3, -0.14, 0.37], coat: 'crew', tone: 1, lift: 0.4 },
      { at: [-0.79, -0.26, -0.72, 0.26], coat: 'black', tone: 1.4, lift: -0.4 },
      { at: [0.055, -0.2, 0.085, 0.2], coat: 'steel', tone: 0.7 },
      // The deck's rails, and the grilles and amber tabs of the utility bay ahead of the bridge.
      { at: [-0.69, 0.268, -0.165, 0.3], coat: 'crew', tone: 1.05 },
      { at: [0.12, 0, 0.3, 0.17], coat: 'black', tone: 1.7, lift: -0.4 },
      { at: [0.12, 0.19, 0.3, 0.235], coat: 'steel', tone: 0.75, lift: 0.4 },
      { at: [0.315, 0.02, 0.36, 0.1], coat: 'amber' },
      // Fins: a cream tip stripe.
      { at: [-0.72, 0.82, -0.6, 0.88], coat: 'cream' },
      // One service hatch on the port tower.
      { at: [0.14, 0.75, 0.21, 0.81], tone: 0.6, lift: -0.5, side: 1 },
    ],
    cuts: [
      [0.07, 0.45, 0.07, 0.94],
      [0.612, 0.45, 0.612, 0.94],
    ],
    seams: [
      [-0.15, 0.46, -0.15, 0.545],
      [0.2, 0.46, 0.2, 0.545],
      [0.24, 0.845, 0.24, 0.93],
      [0.42, 0.845, 0.42, 0.93],
    ],
    vents: [
      [0.38, 0.475, 0.58, 0.53, 5],
      [0.13, 0, 0.29, 0.165, 5],
      [-0.32, 0.72, 0.02, 0.81, 6],
    ],
    rivets: [
      [0.1, 0.89, 0.58, 0.89],
      [-0.33, 0.48, 0.04, 0.48],
    ],
    hazard: [[0.625, 0.47, 0.69, 0.9]],
    numbers: [[0.135, 0.7, 0.14]],
    soot: [[-0.78, 0, 0.2, 0.3]],
  },
};

/** Marks a fitted hull frame or drive brings with its own plating. */
const MODULE_MARKS: Readonly<Record<ShipKitId, Partial<Record<ShipModuleId, Marks>>>> = {
  scout: {
    'frame-standard': {
      plates: [
        // Inboard, ahead of the nacelle: a dark walkway.
        {
          at: [
            [-0.02, 0.3],
            [0.14, 0.24],
            [0.06, 0.34],
            [-0.1, 0.5],
            [-0.18, 0.5],
          ],
          tone: 0.6,
          lift: 0.3,
        },
        // Outboard: one broad plate, and a black flap on a hinge.
        {
          at: [
            [-0.12, 0.49],
            [-0.47, 0.49],
            [-0.52, 0.7],
            [-0.29, 0.7],
          ],
          tone: 1.04,
          lift: 0.5,
        },
        {
          at: [
            [-0.49, 0.46],
            [-0.62, 0.46],
            [-0.64, 0.7],
            [-0.54, 0.7],
          ],
          tone: 0.56,
          lift: 0.3,
        },
      ],
      seams: [[-0.27, 0.49, -0.38, 0.7]],
      rivets: [[-0.16, 0.52, -0.3, 0.68]],
      hazard: [[-0.64, 0.715, -0.45, 0.755]],
    },
    'frame-bastion': {
      plates: [
        { at: [0.05, 0.22, 0.18, 0.5], tone: 0.7, lift: 0.4 },
        { at: [-0.6, 0.5, -0.53, 0.7], coat: 'black', tone: 1.3, lift: -0.4 },
        { at: [-0.5, 0.535, -0.33, 0.665], tone: 0.72, lift: 0.5 },
        { at: [-0.25, 0.535, -0.08, 0.665], coat: 'cream', lift: 0.6 },
        { at: [0, 0.535, 0.15, 0.665], tone: 1.05, lift: 0.5 },
      ],
      cuts: [[-0.55, 0.515, 0.22, 0.515]],
      rivets: [
        [-0.54, 0.7, 0.14, 0.7],
        [0.25, 0.25, 0.2, 0.66],
      ],
      hazard: [[0.185, 0.29, 0.25, 0.51]],
      numbers: [[-0.23, 0.6, 0.1]],
    },
    'frame-gossamer': {
      plates: [
        {
          at: [
            [-0.36, 0.52],
            [-0.44, 0.52],
            [-0.52, 0.66],
            [-0.47, 0.66],
          ],
          coat: 'cream',
          cut: 0.012,
        },
        { at: [-0.52, 0.2, -0.42, 0.5], tone: 0.66, lift: 0.4 },
      ],
      cuts: [
        [-0.22, 0.27, -0.5, 0.27],
        [-0.34, 0.51, -0.54, 0.51],
      ],
      rivets: [[-0.32, 0.52, -0.52, 0.74]],
    },
    'engine-standard': {
      plates: [
        // The nacelle: a black service bay aft, steel, then the pilot's colour up to the intake.
        { at: [-0.65, 0.27, -0.56, 0.49], coat: 'black', tone: 1.6, lift: -0.4 },
        { at: [-0.55, 0.27, -0.42, 0.49], tone: 0.8, lift: 0.3 },
        { at: [-0.4, 0.27, -0.28, 0.49], coat: 'crew', tone: 1.04, lift: 0.5 },
        { at: [-0.27, 0.27, -0.13, 0.49], coat: 'crew', tone: 0.74, lift: 0.4 },
        { at: [-0.24, 0.35, -0.16, 0.41], coat: 'black', lift: -0.6 },
      ],
      seams: [[-0.54, 0.38, -0.43, 0.38]],
      vents: [[-0.645, 0.3, -0.565, 0.46, 3]],
      rivets: [[-0.39, 0.29, -0.29, 0.29]],
    },
    'engine-torch': {
      plates: [
        { at: [-0.31, 0.23, -0.25, 0.5], coat: 'black', lift: -0.5 },
        { at: [-0.24, 0.23, -0.14, 0.5], tone: 0.95, lift: 0.5 },
      ],
      cuts: [
        [-0.62, 0.23, -0.62, 0.5],
        [-0.31, 0.23, -0.31, 0.5],
      ],
      seams: [[-0.31, 0.365, -0.08, 0.365]],
      vents: [[-0.69, 0.28, -0.63, 0.46, 2]],
      hazard: [[-0.135, 0.24, -0.09, 0.49]],
    },
    'engine-vane': {
      plates: [
        { at: [-0.62, 0.3, -0.54, 0.46], coat: 'black', lift: -0.4 },
        { at: [-0.33, 0.3, -0.25, 0.46], coat: 'crew', lift: 0.5 },
      ],
      cuts: [[-0.5, 0.29, -0.5, 0.47]],
      seams: [[-0.68, 0.38, -0.24, 0.38]],
    },
  },
  hauler: {
    'frame-standard': {
      plates: [
        { at: [-0.58, 0.9, -0.52, 1.12], coat: 'black', tone: 1.4, lift: -0.4 },
        { at: [-0.5, 0.92, -0.28, 1.06], tone: 0.95, lift: 0.5 },
        { at: [-0.22, 0.9, -0.1, 1.1], tone: 0.6 },
      ],
      rivets: [[-0.5, 1.085, -0.26, 1.085]],
      hazard: [[-0.265, 0.9, -0.225, 1.1]],
    },
    'frame-bastion': {
      plates: [
        { at: [-0.54, 0.9, -0.4, 1.08], tone: 0.7, lift: 0.5 },
        { at: [0.18, 0.9, 0.3, 1.08], tone: 1.05, lift: 0.5 },
        { at: [0.32, 0.9, 0.42, 1.08], tone: 0.7, lift: 0.4 },
      ],
      cuts: [
        [-0.4, 0.9, -0.4, 1.08],
        [0.3, 0.9, 0.3, 1.08],
      ],
      rivets: [
        [-0.55, 1.095, 0.44, 1.095],
        [-0.55, 0.885, 0.44, 0.885],
      ],
      hazard: [[-0.08, 0.905, -0.01, 1.075]],
    },
    'engine-standard': {
      plates: [
        { at: [-0.71, 0.67, -0.61, 1], coat: 'black', tone: 1.5, lift: -0.4 },
        { at: [-0.495, 0.68, -0.4, 0.98], coat: 'steel', tone: 0.7, lift: 0.4 },
      ],
      cuts: [[-0.6, 0.66, -0.6, 1]],
      vents: [[-0.7, 0.73, -0.62, 0.93, 3]],
    },
    'engine-torch': {
      plates: [{ at: [-0.71, 0.6, -0.65, 0.97], coat: 'black', lift: -0.4 }],
      cuts: [[-0.65, 0.62, -0.65, 0.95]],
      vents: [[-0.71, 0.68, -0.66, 0.9, 2]],
      hazard: [[-0.35, 0.62, -0.3, 0.95]],
    },
    'engine-vane': {
      plates: [
        { at: [-0.7, 0.73, -0.62, 0.93], coat: 'black', lift: -0.4 },
        { at: [-0.48, 0.73, -0.42, 0.93], coat: 'crew', lift: 0.4 },
      ],
      seams: [[-0.62, 0.83, -0.4, 0.83]],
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
