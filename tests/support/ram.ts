import {
  asteroidBodyInto,
  emptyContactBody,
  HULL_SEPARATION,
  shipBodyInto,
} from '../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../shared/physics/contact';
import { IMPACT } from '../../shared/physics/impact';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData, Position, ShipKitId, Velocity } from '../../shared-types';

/** The hull speed change a test ram aims for: squarely one asteroid impact of damage. */
const ONE_IMPACT_RAM = (IMPACT.HULL_HARM + IMPACT.HULL_CRUSH) / 2;

/**
 * Speed change each body feels per unit of closing speed when `rock` meets
 * this hull head-on. A contact is linear in closing speed, so this probe on
 * throwaway copies turns a wanted blow into an approach speed without
 * restating the solver's mass or restitution rules here.
 */
function blowPerUnitSpeed(kitId: ShipKitId, rock: AsteroidData): { hull: number; rock: number } {
  const radius = hullRadiusForKit(kitId);
  const hull = shipBodyInto(
    emptyContactBody(),
    { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } },
    kitId,
    radius
  );
  const probe = asteroidBodyInto(emptyContactBody(), {
    ...rock,
    position: { x: radius + rock.size - 0.5, y: 0 },
    velocity: { x: -1, y: 0 },
    angularVelocity: 0,
  });
  const contact = emptyContactResult();
  if (!resolveContact(hull, probe, HULL_SEPARATION, contact)) {
    throw new Error('Ram probe bodies do not touch');
  }
  return { hull: contact.deltaA, rock: contact.deltaB };
}

/**
 * Set `rock` against the ship's hull on the side `direction` points to,
 * closing on it fast enough that the blow changes the ship's speed by
 * `hullDelta`. Returns the rock (not yet inserted) and the speed change the
 * rock will feel, so a test can say whether it should shatter.
 */
export function rammingRock(
  ship: { position: Position; velocity: Velocity; kitId: ShipKitId },
  rock: AsteroidData,
  hullDelta = ONE_IMPACT_RAM,
  direction: Position = { x: 1, y: 0 }
): { rock: AsteroidData; rockDelta: number } {
  const blow = blowPerUnitSpeed(ship.kitId, rock);
  const speed = hullDelta / blow.hull;
  const length = Math.hypot(direction.x, direction.y);
  const dx = direction.x / length;
  const dy = direction.y / length;
  const reach = hullRadiusForKit(ship.kitId) + rock.size - 0.5;
  return {
    rock: {
      ...rock,
      position: { x: ship.position.x + dx * reach, y: ship.position.y + dy * reach },
      velocity: { x: ship.velocity.x - dx * speed, y: ship.velocity.y - dy * speed },
    },
    rockDelta: blow.rock * speed,
  };
}
