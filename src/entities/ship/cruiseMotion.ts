import { GAME } from '../../../shared/constants/gameplay';
import { loadoutCruise, loadoutThrust } from '../../../shared/loadoutStats';
import { cruiseVelocity } from '../../../shared/shipFlight';
import { TERRAIN } from '../../../shared/terrainConfig';
import { terrainCruiseVelocity } from '../../../shared/terrainTravel';
import type { Ship } from './Ship';

/**
 * Cruise follows the nose with a bidirectional bonus for following contours.
 * The engines push along the nose and hold off any drift across it, so only the
 * speed the hull already has along the nose carries on. That speed is negative
 * for a hull a tow cable or a bounce sent backwards, and the engines have to
 * win it back.
 */
export function advanceCruiseVelocity(
  ship: Pick<Ship, 'position' | 'velocity' | 'angle' | 'kitId' | 'loadout'>,
  speedLimit: number
): void {
  const nose = cruiseVelocity(ship.angle, 1);
  const speed = ship.velocity.x * nose.x + ship.velocity.y * nose.y;
  const acceleration = loadoutThrust(ship) / GAME.FPS;
  const target = terrainCruiseVelocity(ship.position, ship.angle, speedLimit);
  const targetSpeed = Math.hypot(target.x, target.y);
  const propelledSpeed =
    speed > targetSpeed
      ? Math.max(
          targetSpeed,
          speed -
            (speedLimit * TERRAIN.CONTOUR_SPEED_BONUS) /
              (GAME.FPS * TERRAIN.CONTOUR_RELEASE_SECONDS)
        )
      : Math.min(targetSpeed, speed + acceleration * (targetSpeed / speedLimit));
  const scale = targetSpeed > 0 ? propelledSpeed / targetSpeed : 0;
  ship.velocity = { x: target.x * scale, y: target.y * scale };
}

/** Actual terrain speed, excluding collision impulses. */
export function contourSpeedStrength(
  ship: Pick<Ship, 'velocity' | 'knockbackVelocityLimit' | 'kitId' | 'loadout'>
): number {
  const baseline = loadoutCruise(ship);
  if (ship.knockbackVelocityLimit > baseline) {
    return 0;
  }
  return Math.max(
    0,
    Math.min(
      1,
      (Math.hypot(ship.velocity.x, ship.velocity.y) / baseline - 1) / TERRAIN.CONTOUR_SPEED_BONUS
    )
  );
}
