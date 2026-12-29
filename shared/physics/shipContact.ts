import type {
  AsteroidBoost,
  AsteroidPhenomenon,
  Position,
  ShipKitId,
  Velocity,
} from '../../shared-types';
import { MAX_CATCH_UP_TICKS } from '../gameClock';
import type { ShipLoadout } from '../loadout';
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
   * error, so a bounce the pose names still counts inside this band.
   */
  POSE_SKIN: 4,
  /** Most rocks one pose may name as bounced off: more than ever fit around a hull at once. */
  MAX_BOUNCES: 16,
  /**
   * A blow a late pose tells of carries its rock on at most this many ticks at
   * once, so no rock leaps across everyone's screen: every step a page that
   * paints late may owe, since it flies them all at once. Rocks are searched
   * for as far around the pose as one may have come in that time.
   */
  MAX_REWIND_TICKS: MAX_CATCH_UP_TICKS,
  /**
   * Fastest a knocked rock is assumed to move when its rewind window is
   * searched, so the broad-phase box still holds every rock that could have
   * touched the pose: it went faster still the further back it is run.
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
  /**
   * Frames before the same two hulls bump again, or the same hull rams the same
   * rock again. A pilot feels a kick only once the snapshot carrying it
   * arrives, so the poses in flight still close on what they met; this keeps
   * one meeting to one blow. A contact inside the window still pushes the rock
   * (its pose renews the window), but deals no second damage or kick.
   */
  MEETING_FRAMES: 45,
} as const;

/**
 * How a client-flown hull is pushed clear of the rock it hit: the hull alone
 * moves. The server repeats the contact from the pose without pushing the
 * rock (`IMPULSE_ONLY`), so a browser that pushed its predicted rock would
 * drift it away from the rock every other pilot is shown.
 */
export const FLOWN_HULL_SEPARATION: Separation = {
  fraction: 1,
  maxPush: SHIP_CONTACT.HULL_PUSH_PER_TICK,
  moves: 'first',
};

/**
 * A contact that only trades impulse and moves neither body: how the server
 * repeats a hull's contacts, and how a hull meets a rock from a contour rail,
 * whose guidance alone says where the hull is until a blow ends the ride.
 */
export const IMPULSE_ONLY: Separation = { fraction: 0, maxPush: 0, moves: 'both' };

/**
 * Whether a resolved contact ends a rail ride: only one that struck a blow does. A hull whose rail
 * is already carrying it clear of the rock it touches rides on. The browser's own hull contacts,
 * its promise that a Contour Lock will hold, and both of the server's ship-on-rock paths ask this.
 */
export function contactEndsRide(contact: ContactResult): boolean {
  return contact.impulse > 0;
}

/**
 * How a flown pose met one rock: `none` when it did not, `bounced` when its
 * browser resolved this contact and the pose already carries it, and `missed`
 * when it sits inside the rock still closing on it, a contact its browser
 * never predicted (another pilot's cargo, or a rock it had a few px off).
 */
type PoseContact = 'none' | 'bounced' | 'missed';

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
 * moves. `ship` is the pilot's kit and mounted modules, which set its mass, and
 * `hull` is scratch.
 *
 * The blow is always resolved from that velocity before the pose, never from
 * the velocity the pose reports: the pose is the pilot's own claim, and the
 * speed this returns widens what the server lets the hull fly next.
 * `bounced` says whether the pose names this rock among those its browser
 * bounced the hull off (`PlayerMovementUpdate.bounced`); such a contact still
 * counts inside `SHIP_CONTACT.POSE_SKIN` of the rock, since the browser
 * predicted that rock a few px off. A bounce is never guessed from how the
 * velocity changed: brakes, a turn and a tow cable all slow a hull beside a
 * rock it never touches. A pose inside a rock it does not name is a contact
 * its browser missed, and the caller hands the hull its share as a kick.
 */
export function resolvePoseContact(
  hull: ContactBody,
  pose: { position: Position },
  velocity: Velocity,
  ship: { kitId: ShipKitId; loadout?: ShipLoadout | undefined },
  rock: ContactBody,
  bounced: boolean,
  out: ContactResult
): PoseContact {
  const radius = hullRadiusForKit(ship.kitId);
  const dx = rock.position.x - pose.position.x;
  const dy = rock.position.y - pose.position.y;
  const distance = Math.hypot(dx, dy);
  const touching = radius + rock.radius;
  if (distance >= touching + (bounced ? SHIP_CONTACT.POSE_SKIN : 0) || distance < 1e-6) {
    return 'none';
  }
  shipBodyInto(
    hull,
    { position: pose.position, velocity, loadout: ship.loadout },
    ship.kitId,
    // Inside the skin the hull counts as just touching.
    Math.max(radius, distance - rock.radius + 0.01)
  );
  if (!resolveContact(hull, rock, IMPULSE_ONLY, out) || !contactEndsRide(out)) {
    return 'none';
  }
  return bounced ? 'bounced' : 'missed';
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
