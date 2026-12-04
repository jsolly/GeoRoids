import type { Position, Velocity } from '../shared-types';
import { SHIP } from './constants/gameplay';
import { WORLD } from './world';

/**
 * A rare deposit that releases one expanding contour ring when it breaks.
 * The ring pushes each live pilot it passes outward once; the server applies
 * the push and the client draws the ring from these same values.
 */
export const SURGE = {
  /** One sector in this many hosts a surge rock. */
  sectorPeriod: 6,
  /** Ring front travel per 60 Hz frame, in world units. */
  ringSpeed: 7,
  maxRadius: 420,
  /** Outward speed added to a pilot the front passes. */
  pushSpeed: 4 * SHIP.MAX_VELOCITY,
  /** A pushed ship never leaves the ring faster than this. */
  maxShipSpeed: 5 * SHIP.MAX_VELOCITY,
  /** Ships this close to the deadly world rim are never pushed. */
  rimGuard: 1_500,
} as const;

/** Frames from ignition until the front reaches its full radius. */
export const SURGE_LIFETIME_FRAMES = Math.ceil(SURGE.maxRadius / SURGE.ringSpeed);

/** Surge rocks generate this far inside the rim, so a fresh ring never reaches the guard band. */
export const SURGE_RIM_CLEARANCE = SURGE.rimGuard + SURGE.maxRadius;

/** Pure sector hash; distinct from the colossal hash so the two rarely coincide by construction. */
export function sectorHostsSurge(x: number, y: number, seed: number): boolean {
  return (
    ((Math.imul(x, 1103515245) ^ Math.imul(y, 2654435761) ^ Math.imul(seed, 40503)) >>> 0) %
      SURGE.sectorPeriod ===
    0
  );
}

/** Ring front radius after `frames` simulation frames. */
export function surgeRingRadius(frames: number): number {
  if (!Number.isFinite(frames) || frames <= 0) {
    return 0;
  }
  return Math.min(SURGE.maxRadius, frames * SURGE.ringSpeed);
}

/** True when the front swept across a hull of `hullRadius` this frame. */
export function surgeFrontCrosses(
  previousRadius: number,
  radius: number,
  distance: number,
  hullRadius: number
): boolean {
  return distance > previousRadius - hullRadius && distance <= radius + hullRadius;
}

/** Ships inside the rim guard are left alone, so a ring can never throw anyone into the wall. */
export function surgeMayPush(position: Position): boolean {
  return Math.hypot(position.x, position.y) <= WORLD.radius - SURGE.rimGuard;
}

/** The ship's velocity after one outward push from `origin`, capped at `SURGE.maxShipSpeed`. */
export function surgePushVelocity(origin: Position, position: Position, velocity: Velocity) {
  const dx = position.x - origin.x;
  const dy = position.y - origin.y;
  const distance = Math.hypot(dx, dy);
  const nx = distance < 1e-6 ? 1 : dx / distance;
  const ny = distance < 1e-6 ? 0 : dy / distance;
  const pushed = { x: velocity.x + nx * SURGE.pushSpeed, y: velocity.y + ny * SURGE.pushSpeed };
  const speed = Math.hypot(pushed.x, pushed.y);
  if (speed <= SURGE.maxShipSpeed) {
    return pushed;
  }
  return {
    x: (pushed.x / speed) * SURGE.maxShipSpeed,
    y: (pushed.y / speed) * SURGE.maxShipSpeed,
  };
}
