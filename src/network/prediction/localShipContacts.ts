import { isCombatantImmune } from '../../../shared/combat';
import { emptyContactBody, shipBodyInto } from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import {
  FLOWN_HULL_SEPARATION,
  hullRams,
  IMPULSE_ONLY,
  rockTakesRam,
} from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { Ship } from '../../entities/ship/Ship';
import type { MotionDiagnostics } from './motionDiagnostics';
import type { RockMotion } from './rockMotion';

const hull = emptyContactBody();
const rock = emptyContactBody();
const contact = emptyContactResult();

/**
 * Whether the local hull meets rocks this frame: it flies itself, is not on
 * a ride or downed, and is past its protection unless a rail or bridge holds
 * it (`hullRams`). The server applies the same rule to the poses it reads.
 */
export function localHullRams(ship: Ship, spawnProtectionFrames: number): boolean {
  return (
    !ship.serverOwnsMotion &&
    !ship.furnaceTransit &&
    !ship.rescue &&
    (ship.downedUntil === null || ship.downedUntil === 0) &&
    hullRams({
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
  );
}

/**
 * The local hull meets the rocks it predicts, with the same contact the
 * server repeats from its poses (`ContactCombat.poseContact`): both bodies
 * take the impulse at once, so a ram bounces this frame and the pilot keeps
 * flying. The next pose names the rock (`RockMotion.noteBounce`), so the
 * server repeats this contact and never has to guess it. Only the hull is eased
 * out of an overlap, at most `SHIP_CONTACT.HULL_PUSH_PER_TICK` a frame, so a
 * snapshot that corrects a rock onto it never throws the ship and the rock
 * stays where the server, which never pushes it for this hull, will put it. A
 * hull on a contour rail is not eased at all: the push would take it off the
 * rail its pose claims, which the server refuses. The bounce is the ship's
 * own motion, so the speed it leaves with is let past the cruise cap while it
 * bleeds off, as a server knockback is; a rail ride ends on the blow. Returns
 * how many rocks the hull hit.
 */
export function resolveLocalShipContacts(
  ship: Ship,
  spawnProtectionFrames: number,
  rocks: RockMotion,
  diagnostics: MotionDiagnostics
) {
  if (!localHullRams(ship, spawnProtectionFrames)) {
    return 0;
  }
  const radius = hullRadiusForKit(ship.kitId);
  let hits = 0;
  for (const predicted of rocks.predicted()) {
    const roid = predicted.roid;
    if (roid.health <= 0 || !rocks.isThere(roid) || !rockTakesRam(ship, roid)) {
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
    predicted.contactBodyInto(rock);
    const separation = ship.contourLock ? IMPULSE_ONLY : FLOWN_HULL_SEPARATION;
    if (!resolveContact(hull, rock, separation, contact) || contact.impulse === 0) {
      continue;
    }
    body.angularVelocity = rock.spin;
    ship.knockbackVelocityLimit = Math.max(
      ship.knockbackVelocityLimit,
      Math.hypot(ship.velocity.x, ship.velocity.y)
    );
    ship.releaseContourLock();
    rocks.noteBounce(roid.id);
    diagnostics.noteLocalContact();
    hits += 1;
  }
  return hits;
}
