import { GAME } from '../../../shared/constants/gameplay';
import { loadoutCruise, loadoutThrust } from '../../../shared/loadoutStats';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { terrainCruiseVelocity, terrainSpeedLimit } from '../../../shared/terrainTravel';
import type { Position, Velocity } from '../../../shared-types';
import { addPositionAndVelocity } from '../../utils/mathUtils';
import { advanceCruiseVelocity } from './cruiseMotion';
import type { Ship } from './Ship';
import { applyThrustOrFriction } from './shipUtils';

/** What a hull flying itself off any rail is made of. */
export interface FreeHull extends Pick<Ship, 'angle' | 'thrusting' | 'kitId' | 'loadout'> {
  position: Position;
  velocity: Velocity;
  /** The speed a blow left the hull with, fading: above cruise, the hull flies its throw. */
  throwSpeed: number;
  /** How fast a blow lets the hull fly past the terrain's own limit, fading with the throw. */
  overspeed: number;
}

/** The fastest `hull` may fly its next step. */
export function flightLimit(hull: FreeHull): number {
  return Math.max(terrainSpeedLimit(hull.position, loadoutCruise(hull)), hull.overspeed);
}

/**
 * The fastest a thrown hull's engines leave it: the top speed they reach on
 * this heading, or the speed the blow left it with while that is faster. A
 * hull leaning on a rock takes a blow from it every step, and engines that
 * pushed on past their own top speed after each would drive the rock with
 * them, ever faster.
 */
function fastestUnderThrust(hull: FreeHull, cruise: number): number {
  const target = terrainCruiseVelocity(hull.position, hull.angle, cruise);
  return Math.max(Math.hypot(target.x, target.y), Math.hypot(hull.velocity.x, hull.velocity.y));
}

/**
 * One 60 Hz step of a hull off any rail, no faster than `limit` (`flightLimit`), with a tow cable
 * pulling it by `pull`. The ship flies every step by this, and its look ahead (`Ship.flightAhead`)
 * flies the same steps on a copy.
 */
export function stepFreeFlight(
  hull: FreeHull,
  limit: number,
  friction: number,
  pullX: number,
  pullY: number
): void {
  const cruise = loadoutCruise(hull);
  const acceleration = loadoutThrust(hull) / GAME.FPS;
  if (hull.thrusting && hull.throwSpeed <= cruise) {
    // Contour alignment adds speed while cruise continues to follow the nose.
    // A blow keeps its motion until the excess speed decays.
    advanceCruiseVelocity(hull, cruise);
  } else {
    hull.velocity = applyThrustOrFriction(
      hull.velocity,
      hull.angle,
      hull.thrusting ? acceleration : 0,
      friction,
      hull.thrusting ? Math.min(limit, fastestUnderThrust(hull, cruise)) : limit
    );
  }
  if (!hull.thrusting && hull.throwSpeed <= cruise) {
    const current = Math.hypot(hull.velocity.x, hull.velocity.y);
    const next = Math.max(0, current - acceleration);
    hull.velocity =
      current > 0
        ? { x: (hull.velocity.x * next) / current, y: (hull.velocity.y * next) / current }
        : { x: 0, y: 0 };
  }
  // The cable's pull lands after cruise, which renormalizes speed along the
  // nose and would otherwise discard which way the load pulls.
  hull.velocity.x += pullX;
  hull.velocity.y += pullY;
  const speed = Math.hypot(hull.velocity.x, hull.velocity.y);
  if (speed > limit) {
    hull.velocity.x *= limit / speed;
    hull.velocity.y *= limit / speed;
  }
  hull.throwSpeed *= PLAYER_MOTION.knockbackRetention;
  hull.overspeed *= PLAYER_MOTION.knockbackRetention;
  hull.position = addPositionAndVelocity(hull.position, hull.velocity);
}
