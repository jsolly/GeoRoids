import type { Velocity } from '../shared-types';
import { ASTEROID_INTERACTIONS } from './asteroidPhenomena';
import { LASER } from './constants/gameplay';

/**
 * The age, in ticks, at which a bolt flying at `velocity` is spent: it has crossed its reach, or
 * outlived the guard that ends a shot its ship's own motion left all but standing still. A bounce
 * turns a bolt and never changes its speed, so one velocity tells its whole life, to the server
 * that ends it and to every browser that draws it.
 */
export function boltLifeTicks(velocity: Velocity): number {
  const speed = Math.hypot(velocity.x, velocity.y);
  return Math.min(
    Math.ceil(LASER.MAX_TRAVEL_DISTANCE / speed),
    ASTEROID_INTERACTIONS.maxLaserFrames + 1
  );
}
