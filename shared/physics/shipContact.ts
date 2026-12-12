import type {
  AsteroidBoost,
  AsteroidPhenomenon,
  Position,
  ShipKitId,
  Velocity,
} from '../../shared-types';
import { hullRadiusForKit } from '../shipKits';
import { type ContactBody, type Separation, shipBodyInto } from './body';
import { type ContactResult, resolveContact } from './contact';

/**
 * Ship-on-rock contact for a client-flown hull. The browser resolves its own
 * hull against the rocks it predicts and keeps flying; the server resolves the
 * same contact again from the poses it accepts, against its own rocks, without
 * taking the ship over (`server/core/ContactCombat.ts`). Units follow the
 * belt: px and px per 60 Hz tick.
 */
export const SHIP_CONTACT = {
  /**
   * A pose the browser already pushed clear sits within the slop of the rock
   * it predicted. The server's rock can be a few px further off by prediction
   * error, so inside this band a pose that also shows the bounce still counts
   * as the contact it is.
   */
  POSE_SKIN: 4,
  /** Speed lost toward the rock between two poses that reads as a bounce, in px per tick. */
  BOUNCE_EVIDENCE: 0.02,
  /** A late pose is checked against rocks rewound at most this many ticks. */
  MAX_REWIND_TICKS: 30,
  /**
   * Fastest a knocked rock is assumed to move while its rewind window is
   * searched, so the broad-phase box still holds every rock that could have
   * touched the pose.
   */
  REWIND_SEARCH_SPEED: 4,
  /** Speed above the server's own post-contact result that a pose may report. */
  SPEED_TOLERANCE: 0.35,
  /**
   * Furthest a contact pushes a client-flown hull out of a rock in one tick,
   * in px. A ram overlaps by less than a tick of closing speed and the bounce
   * itself carries the hull clear; a deep overlap only appears when a
   * snapshot corrects a predicted rock onto the hull, and that eases out
   * over a few ticks instead of throwing the ship.
   */
  HULL_PUSH_PER_TICK: 2,
} as const;

/**
 * How a client-flown hull is pushed clear of the rock it hit: the hull alone
 * moves. The server repeats the contact from the pose without pushing the
 * rock (`POSE_CONTACT`), so a browser that pushed its predicted rock would
 * drift it away from the rock every other pilot is shown.
 */
export const FLOWN_HULL_SEPARATION: Separation = {
  fraction: 1,
  maxPush: SHIP_CONTACT.HULL_PUSH_PER_TICK,
  moves: 'first',
};

/**
 * A pose is checked against rocks without moving either body: the browser
 * owns where its hull ends up, and the rock keeps its position.
 */
const POSE_CONTACT: Separation = { fraction: 0, maxPush: 0, moves: 'both' };

/**
 * Repeat the contact one flown pose made with one rock. The server runs it on
 * every pose it accepts (`server/core/ContactCombat.ts`), and the browser runs
 * it on the poses the server has not read yet when it carries a snapshot
 * forward (`src/network/prediction/rockMotion.ts`), so both arrive at the
 * same knocked rock.
 *
 * `incoming` is the hull's velocity before the pose, which the hull's share
 * of the blow changes in place; `rock` stands where it was on the tick the
 * pose was flown for, and takes its share in its velocity and spin. Neither
 * body moves. `hull` is scratch. A pose that sits within
 * `SHIP_CONTACT.POSE_SKIN` of the rock counts only when it shows the bounce:
 * that is the contact the browser resolved against a rock it predicted a few
 * px off. Returns whether the pose met the rock and exchanged an impulse.
 */
export function resolvePoseContact(
  hull: ContactBody,
  pose: { position: Position; velocity: Velocity },
  incoming: Velocity,
  kitId: ShipKitId,
  rock: ContactBody,
  out: ContactResult
): boolean {
  const radius = hullRadiusForKit(kitId);
  const dx = rock.position.x - pose.position.x;
  const dy = rock.position.y - pose.position.y;
  const distance = Math.hypot(dx, dy);
  const touching = radius + rock.radius;
  if (distance >= touching + SHIP_CONTACT.POSE_SKIN || distance < 1e-6) {
    return false;
  }
  if (distance >= touching) {
    const bounce =
      ((pose.velocity.x - incoming.x) * dx + (pose.velocity.y - incoming.y) * dy) / distance;
    if (bounce > -SHIP_CONTACT.BOUNCE_EVIDENCE) {
      return false;
    }
  }
  hull.position = pose.position;
  hull.velocity = incoming;
  // Inside the skin the hull counts as just touching.
  shipBodyInto(hull, hull, kitId, Math.max(radius, distance - rock.radius + 0.01));
  return resolveContact(hull, rock, POSE_CONTACT, out) && out.impulse !== 0;
}

/** Whether a hull rams rocks at all. Protection lets a hull pass, except on a rail or a bridge. */
export function hullRams(hull: {
  immune: boolean;
  contourLocked: boolean;
  contourTransit: boolean;
}): boolean {
  return !hull.immune || hull.contourLocked || hull.contourTransit;
}

/**
 * Whether `rock` takes part in a ram with `hull`. A burning rock flies itself,
 * and a Hauler passes through the rock its own harpoon holds.
 */
export function rockTakesRam(
  hull: { kitId: ShipKitId; harpoonTargetId?: string | null | undefined },
  rock: { id: string; boost?: AsteroidBoost | null | undefined }
): boolean {
  return (
    rock.boost?.phase !== 'burning' &&
    !(hull.kitId === 'hauler' && hull.harpoonTargetId === rock.id)
  );
}

/** A pinball bumper is fixed in place: every contact treats it as immovable. */
export function rockIsAnchored(rock: {
  phenomenon?: AsteroidPhenomenon | null | undefined;
}): boolean {
  return rock.phenomenon?.kind === 'reflective';
}
