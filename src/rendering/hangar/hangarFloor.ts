/**
 * Colors and measures of the hangar stage both backends share: the landing pad
 * the model hovers over (a dark glossy deck that mirrors the hull, a steel lip
 * and a ring of lights), the measured grid with its fore and port axes, the
 * contact shadow, the snap's shockwave, and the hero model's surface look.
 * GeoRoids colors: teal fore axis (the pilot's own crew color), lilac port
 * axis, slate grid.
 */

import { hullRadiusForKit } from '../../../shared/shipKits';
import type { ShipKitId } from '../../../shared-types';
import { CREW_LOOK, hexToRgb, type Rgb } from '../scene/shading';

export const HANGAR_FLOOR = {
  /** The deck under the pad's gloss, centre and edge. */
  deck: hexToRgb('#16243A'),
  deckEdge: hexToRgb('#070C18'),
  /** How much of what lies under the pad (its reflections) the deck covers. */
  deckAlpha: 0.78,
  /** Pad radius, its steel lip and ring of lights, in model units. */
  padRadius: 1.32,
  lip: hexToRgb('#A5B4CB'),
  lipAlpha: 0.7,
  lights: hexToRgb('#5EEAD4'),
  lightsRadius: 1.24,
  lightCount: 36,
  /** The key light's pool on the deck, centred up-left of the model like the key. */
  pool: hexToRgb('#24465A'),
  minor: hexToRgb('#64748B'),
  major: hexToRgb('#94A3B8'),
  fore: hexToRgb('#5EEAD4'),
  port: hexToRgb('#C4B5FD'),
  minorAlpha: 0.2,
  majorAlpha: 0.32,
  shadowAlpha: 0.75,
  ring: hexToRgb('#CCFBF1'),
  /** Floor half-size in model units. */
  reach: 2.6,
} as const;

export interface HangarLook {
  readonly identity: Rgb;
  readonly albedo: number;
  readonly gloss: number;
  readonly glow: number;
  readonly rim: number;
}

/** The pilot's own hull: crew teal paint, engines at a warm idle glow. */
export const HANGAR_LOOK: HangarLook = {
  identity: CREW_LOOK.local.identity,
  albedo: CREW_LOOK.local.albedo,
  gloss: CREW_LOOK.local.gloss,
  glow: 0.8,
  rim: 1.2,
};

/**
 * Grid spacing in model units for a kit: one cell is 5 m on a Scout and 10 m
 * on a Hauler, where one world unit is one metre and the model's radius is
 * the hull's hit radius.
 */
export function gridMetres(kitId: ShipKitId): { metres: number; spacing: number } {
  const metres = kitId === 'hauler' ? 10 : 5;
  return { metres, spacing: metres / hullRadiusForKit(kitId) };
}
