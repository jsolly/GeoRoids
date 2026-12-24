import type { Position } from '../../shared-types';
import { lastMeteorLanding } from '../network/meteorField';

/** A body counts as a blow's source within this much of touching the hull. */
const SOURCE_REACH = 90;
/** A meteor that burst this recently is what the hull just lost its health to, in ms. */
const LANDING_MS = 250;

/** Bodies of one kind that can hurt a ship; those without a radius of their own share the set's. */
export interface BlowSources {
  readonly bodies: readonly { position: Position; r?: number }[];
  readonly radius: number;
}

/**
 * Canvas bearing (0 = east, y down) from a ship that just lost health toward what hit it: a meteor
 * that burst this instant, else the nearest body touching (or nearly touching) the hull; NaN if
 * neither is there.
 */
export function blowBearing(
  ship: Position,
  shipR: number,
  sources: readonly BlowSources[],
  now: number
): number {
  const landing = lastMeteorLanding();
  if (now - landing.at < LANDING_MS) {
    return Math.atan2(landing.y - ship.y, landing.x - ship.x);
  }
  let best = Number.POSITIVE_INFINITY;
  let bearing = Number.NaN;
  for (const set of sources) {
    for (const body of set.bodies) {
      const dx = body.position.x - ship.x;
      const dy = body.position.y - ship.y;
      const gap = Math.hypot(dx, dy) - shipR - (body.r ?? set.radius);
      if (gap < SOURCE_REACH && gap < best) {
        best = gap;
        bearing = Math.atan2(dy, dx);
      }
    }
  }
  return bearing;
}
