/**
 * What the hangar's two renderers and its thumbnails share: the hero model's
 * crew color and engine heat, and the scale of the deck's measured grid.
 */

import { hullRadiusForKit } from '../../../shared/shipKits';
import type { ShipKitId } from '../../../shared-types';
import { CREW_LOOK, type Rgb } from '../scene/shading';
import { HAULER_SCALE } from './hero/haulerHero';

export interface HangarLook {
  readonly identity: Rgb;
  /** Engine throat heat, 1 at idle. */
  readonly glow: number;
}

/** The pilot's own hull: crew teal paint, engines at a warm idle glow. */
export const HANGAR_LOOK: HangarLook = { identity: CREW_LOOK.local.identity, glow: 0.8 };

/**
 * Grid spacing in model units for a kit: one cell is 5 m on a Scout and 10 m
 * on a Hauler, where one world unit is one metre and a hull's hit radius is
 * the model's outline radius.
 */
export function gridMetres(kitId: ShipKitId) {
  return kitId === 'hauler'
    ? { metres: 10, spacing: (10 / hullRadiusForKit(kitId)) * HAULER_SCALE }
    : { metres: 5, spacing: 5 / hullRadiusForKit(kitId) };
}
