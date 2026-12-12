import { isCombatantImmune } from '../../../shared/combat';
import { asteroidBodyInto, emptyContactBody, shipBodyInto } from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import {
  FLOWN_HULL_SEPARATION,
  hullRams,
  rockIsAnchored,
  rockTakesRam,
} from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { Ship } from '../../entities/ship/Ship';
import type { MotionDiagnostics } from './motionDiagnostics';
import type { RockFrame, RockMotion } from './rockMotion';

const hull = emptyContactBody();
const rock = emptyContactBody();
const contact = emptyContactResult();

/**
 * The local hull meets the rocks it predicts, with the same contact the
 * server repeats from its poses (`ContactCombat.poseContact`): both bodies
 * take the impulse at once, so a ram bounces this frame and the pilot keeps
 * flying, and the hull is eased out of any overlap at most
 * `SHIP_CONTACT.HULL_PUSH_PER_TICK` a frame, so a snapshot that corrects a
 * rock onto it never throws the ship. The bounce is the ship's own motion,
 * so the speed it leaves with is let past the cruise cap while it bleeds off,
 * as a server knockback is; a rail ride ends on the blow. Returns how many
 * rocks the hull hit.
 */
export function resolveLocalShipContacts(
  ship: Ship,
  spawnProtectionFrames: number,
  rocks: RockMotion,
  frame: RockFrame,
  diagnostics: MotionDiagnostics
) {
  if (
    ship.serverOwnsMotion ||
    ship.furnaceTransit ||
    ship.rescue ||
    (ship.downedUntil !== null && ship.downedUntil !== 0) ||
    !hullRams({
      immune: isCombatantImmune({
        exploding: ship.exploding,
        health: ship.health,
        blinkCount: ship.blinkCount,
        spawnProtectionTimer: spawnProtectionFrames,
        overlayHold: ship.movementLocked,
      }),
      contourLocked: ship.contourLock !== null,
      contourTransit: false,
    })
  ) {
    return 0;
  }
  const radius = hullRadiusForKit(ship.kitId);
  let hits = 0;
  for (const predicted of rocks.predicted()) {
    const roid = predicted.roid;
    if (roid.health <= 0 || !rockTakesRam(ship, roid)) {
      continue;
    }
    const body = predicted.body;
    const reach = radius + roid.r;
    const dx = body.position.x - ship.position.x;
    const dy = body.position.y - ship.position.y;
    if (dx * dx + dy * dy >= reach * reach) {
      continue;
    }
    shipBodyInto(hull, ship, ship.kitId, radius);
    asteroidBodyInto(
      rock,
      {
        position: body.position,
        velocity: body.velocity,
        angularVelocity: body.angularVelocity,
        size: roid.r,
        ...(roid.material !== undefined ? { material: roid.material } : {}),
      },
      rockIsAnchored(roid)
    );
    if (!resolveContact(hull, rock, FLOWN_HULL_SEPARATION, contact) || contact.impulse === 0) {
      continue;
    }
    body.angularVelocity = rock.spin;
    ship.knockbackVelocityLimit = Math.max(
      ship.knockbackVelocityLimit,
      Math.hypot(ship.velocity.x, ship.velocity.y)
    );
    ship.releaseContourLock();
    rocks.holdForContact(predicted, frame);
    diagnostics.noteLocalContact();
    hits += 1;
  }
  return hits;
}
