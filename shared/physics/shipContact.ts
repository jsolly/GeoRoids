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
 * How a flown pose met one rock: `none` when it did not, `shown` when the
 * pose already carries the bounce its browser resolved, and `missed` when it
 * sits inside the rock still closing on it, a contact its browser never
 * predicted (another pilot's cargo, or a rock it had a few px off).
 */
type PoseContact = 'none' | 'shown' | 'missed';

/**
 * Repeat the contact one flown pose made with one rock. The server runs it on
 * every pose it accepts (`server/core/ContactCombat.ts`), and the browser runs
 * it on the poses the server has not read yet when it carries a snapshot
 * forward (`src/network/prediction/rockMotion.ts`), so both arrive at the
 * same knocked rock.
 *
 * `velocity` holds the hull's velocity before the pose on the way in (the
 * velocity the server last accepted) and its velocity after this rock's share
 * of the blow on the way out; `rock` stands where it was on the tick the pose
 * was flown for, and takes its share in its velocity and spin. Neither body
 * moves. `hull` is scratch.
 *
 * The blow is always resolved from that velocity before the pose, never from
 * the velocity the pose reports: the pose is the pilot's own claim, and the
 * speed this returns widens what the server lets the hull fly next. A pose
 * that shows the bounce (its velocity lost speed toward the rock) is the
 * contact its browser resolved, and inside `SHIP_CONTACT.POSE_SKIN` of the
 * rock it still counts, since the browser predicted that rock a few px off. A
 * pose inside the rock that shows no bounce is a contact its browser missed
 * (another pilot's cargo, or a rock it had a few px off), and the caller hands
 * the hull its share as a kick.
 */
export function resolvePoseContact(
  hull: ContactBody,
  pose: { position: Position; velocity: Velocity },
  velocity: Velocity,
  kitId: ShipKitId,
  rock: ContactBody,
  out: ContactResult
): PoseContact {
  const radius = hullRadiusForKit(kitId);
  const dx = rock.position.x - pose.position.x;
  const dy = rock.position.y - pose.position.y;
  const distance = Math.hypot(dx, dy);
  const touching = radius + rock.radius;
  if (distance >= touching + SHIP_CONTACT.POSE_SKIN || distance < 1e-6) {
    return 'none';
  }
  const bounce =
    ((pose.velocity.x - velocity.x) * dx + (pose.velocity.y - velocity.y) * dy) / distance;
  const shown = bounce <= -SHIP_CONTACT.BOUNCE_EVIDENCE;
  if (!shown && distance >= touching) {
    return 'none';
  }
  hull.position = pose.position;
  hull.velocity = velocity;
  // Inside the skin the hull counts as just touching.
  shipBodyInto(hull, hull, kitId, Math.max(radius, distance - rock.radius + 0.01));
  if (!resolveContact(hull, rock, POSE_CONTACT, out) || out.impulse === 0) {
    return 'none';
  }
  return shown ? 'shown' : 'missed';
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
