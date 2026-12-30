/**
 * A crew hull as four small pictures: what `shipBake.ts` writes and both world renderers light
 * (`shipLight.ts`). It stands apart from the baker, which reads the play models,
 * so that only the bake worker ever does.
 */

import type { ShipLoadout } from '../../../shared/loadout';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';

/** Side of a hull's pictures, in texels, and the model units from their centre to an edge. */
export const HULL_MAP = 512;
export const HULL_REACH = 1.28;
/** The heights the pictures' height channels span. */
export const HULL_LOW = -0.14;
export const HULL_HIGH = 0.5;

/** The crew share and the gloss a full byte of `ShipBake.finish` stands for. */
export const FINISH_RANGE = 1.25;

/** A place on the hull where fire leaves it, in model units. */
export interface HullMount {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Half its width. */
  readonly radius: number;
}

export interface ShipFit {
  readonly kitId: ShipKitId;
  readonly utility: HaulerUtilityId | null;
  readonly loadout: ShipLoadout;
}

/** The baked hull. Every picture is `HULL_MAP` square RGBA bytes, row 0 at y = -`HULL_REACH`. */
export interface ShipBake {
  /** The surface's own colour, and how much of the texel the hull covers. */
  readonly paint: Uint8Array;
  /** Share that takes the pilot's colour, gloss, metal, glass. */
  readonly finish: Uint8Array;
  /** Normal x, y (0.5 is none), height of the top and of the underside. */
  readonly relief: Uint8Array;
  /** Light from the bells and from the guns, the surface's own light, open sky. */
  readonly light: Uint8Array;
  /** Engine bells: the one on the spine first when the kit has it, then port and starboard. */
  readonly bells: readonly HullMount[];
  /** Muzzles, port then starboard. */
  readonly guns: readonly HullMount[];
  /** How far fore the hull reaches. */
  readonly nose: number;
  /**
   * Farthest planar reach at rolls spread evenly over -`HULL_ROLL` to `HULL_ROLL`, with the
   * nozzles swung as far as they go: its own, or
   * its stock hull's when that is greater, so every fit of a kit is drawn at one scale.
   */
  readonly reach: Float32Array;
}

/** What the bake worker answers a fit with. */
export type ShipBakeAnswer =
  | { readonly fit: ShipFit; readonly bake: ShipBake }
  | { readonly fit: ShipFit; readonly failure: string };

/**
 * How many times its own height a hull counts while it rolls. Seen straight down a hull hides its
 * height, and one rolled 25 degrees only narrows by a tenth on both sides alike. Counting its
 * height for a little more slides the spine and pods across the wings, so the ship plainly leans.
 */
export const HULL_DEPTH = 1.1;
/**
 * The side a roll raises comes toward the eye and the side it drops goes away: drawn size gained per
 * model unit of that height. The inside wing of a turn narrows and the outside one widens.
 */
export const HULL_LOOM = 0.48;
/** The deepest roll `ShipBake.reach` covers: 25 degrees, the art canon's limit for a hull. */
export const HULL_ROLL = (25 * Math.PI) / 180;

/**
 * The main nozzles swing on a joint `hinge` model units along the hull, those `inner` to `outer` from
 * the spine: `HullRow.gimbal` is how far across a bell `GIMBAL_LENGTH` behind the joint has moved.
 */
export const GIMBAL: Readonly<
  Record<ShipKitId, readonly [hinge: number, inner: number, outer: number]>
> = { scout: [-0.64, 0, 0.29], hauler: [-0.7, 0.42, 0.82] };
export const GIMBAL_LENGTH = 0.25;
/** The farthest across a nozzle's lip swings, in model units. */
export const GIMBAL_MOST = 0.03;
/** How far across the nozzle at (x, y) of a kit has swung. */
export function gimbalAt(kitId: ShipKitId, gimbal: number, x: number, y: number): number {
  const [hinge, inner, outer] = GIMBAL[kitId];
  const out = Math.abs(y);
  return out < inner || out > outer
    ? 0
    : gimbal * Math.min(1, Math.max(0, (hinge - x) / GIMBAL_LENGTH));
}

/** The Hauler's cargo lids: one plane in the pilot's colour, until a load's crates cover it. */
export const HAULER_DECK = { x0: -0.555, x1: -0.265, half: 0.225 } as const;
