import { isCombatantImmune } from '../../../shared/combat';
import { emptyContactBody, shipBodyInto } from '../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../shared/physics/contact';
import { shoulderedRockBreaks } from '../../../shared/physics/impact';
import {
  contactStrikes,
  FLOWN_HULL_SEPARATION,
  hullRams,
  hullShoulders,
  IMPULSE_ONLY,
  massShare,
  rockTakesRam,
  shoulderedSpeed,
} from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { Roid } from '../../entities/roid/Roid';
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
 * own motion, flown until it fades as a server knockback is (`Ship.takeBlow`),
 * and a rail ride ends on it. A rider shoulders a light rock aside instead
 * (`hullShoulders`): the rock takes the same blow and the ride goes on, slower, and a
 * rock the blow shatters is out of the rider's way at once (`RockMotion.breakRock`).
 * Returns the rocks it shattered.
 */
export function resolveLocalShipContacts(
  ship: Ship,
  spawnProtectionFrames: number,
  rocks: RockMotion,
  diagnostics: MotionDiagnostics
): Roid[] {
  const shattered: Roid[] = [];
  if (!localHullRams(ship, spawnProtectionFrames)) {
    return shattered;
  }
  const radius = hullRadiusForKit(ship.kitId);
  const flown = { ...ship.velocity };
  let shouldered = false;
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
    const shoulders = ship.contourLock !== null && hullShoulders(hull, rock);
    const separation = ship.contourLock ? IMPULSE_ONLY : FLOWN_HULL_SEPARATION;
    if (!resolveContact(hull, rock, separation, contact) || !contactStrikes(contact)) {
      continue;
    }
    body.angularVelocity = rock.spin;
    if (shoulders) {
      shouldered = true;
      if (shoulderedRockBreaks(roid, contact.deltaB, massShare(hull, rock))) {
        rocks.breakRock(roid);
        shattered.push(roid);
      }
    } else {
      ship.takeBlow();
    }
    rocks.noteBounce(roid.id);
    diagnostics.noteLocalContact();
  }
  if (shouldered && ship.contourLock) {
    // The pose about to go says how the hull flew this step; the next step pays for the blow.
    const left = shoulderedSpeed(flown, ship.velocity);
    ship.velocity = flown;
    ship.slowRide(left);
  }
  return shattered;
}
