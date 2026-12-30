/**
 * The coats a hull wears in play: the hero model's own paint plan (`scripts/models/play/`), each coat
 * at the value play's light wants of it.
 */

import type { Rgb } from './shading';

export interface Coat {
  readonly color: Readonly<Rgb>;
  /** Share of the pilot's colour in it. */
  readonly crew: number;
  readonly gloss: number;
  readonly metal: number;
  readonly glass?: number;
}

export const COATS = {
  crew: { color: [0, 0, 0], crew: 1, gloss: 0.6, metal: 0 },
  cream: { color: [0.66, 0.61, 0.51], crew: 0, gloss: 0.4, metal: 0 },
  white: { color: [0.72, 0.73, 0.74], crew: 0, gloss: 0.4, metal: 0 },
  steel: { color: [0.46, 0.48, 0.52], crew: 0, gloss: 1, metal: 1 },
  works: { color: [0.09, 0.1, 0.125], crew: 0, gloss: 0.6, metal: 0.3 },
  slate: { color: [0.2, 0.225, 0.27], crew: 0, gloss: 0.5, metal: 0.1 },
  glass: { color: [0.02, 0.05, 0.09], crew: 0, gloss: 1.2, metal: 0, glass: 1 },
  cell: { color: [0.02, 0.05, 0.19], crew: 0, gloss: 1.1, metal: 0.2 },
  copper: { color: [0.62, 0.29, 0.14], crew: 0, gloss: 1, metal: 1 },
  /** The stained lip of an engine bell. */
  lip: { color: [0.36, 0.3, 0.34], crew: 0, gloss: 1, metal: 1 },
  amber: { color: [0.82, 0.38, 0.04], crew: 0, gloss: 0.5, metal: 0 },
  gold: { color: [0.62, 0.4, 0.12], crew: 0, gloss: 1, metal: 0.8 },
} as const satisfies Readonly<Record<string, Coat>>;

export type CoatName = keyof typeof COATS;
export const COAT_NAMES = Object.keys(COATS) as readonly CoatName[];
