import type {
  AsteroidBoost,
  AsteroidMaterial,
  AsteroidPhenomenon,
  ContourLockState,
  Position,
  ShipKitId,
  Velocity,
} from '../../shared-types';
import { MAX_CATCH_UP_TICKS } from '../gameClock';
import type { ShipLoadout } from '../loadout';
import { hullRadiusForKit } from '../shipKits';
import { type ContactBody, type Separation, shipBodyInto } from './body';
import { type ContactResult, resolveContact } from './contact';
import { hullImpactDamage, IMPACT, rockBreaksOnImpact } from './impact';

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
   * The heaviest rock a rail rider shoulders aside, as a share of its own hull's mass
   * (`hullShoulders`). A hull that rams one at rest square on still keeps two fifths of its speed.
   */
  SHOULDER_MASS_SHARE: 0.75,
  /**
   * Frames before the same two hulls bump again, or the same hull rams the same
   * rock again. A pilot feels a kick only once the snapshot carrying it
   * arrives, so the poses in flight still close on what they met; this keeps
   * one meeting to one blow. A contact inside the window still pushes the rock
   * (its pose renews the window), but deals no second damage or kick.
   */
  MEETING_FRAMES: 45,
  /**
   * How fast a rock a rail rider shoulders aside leaves its way sideways, at least, in px a tick. The
   * rail holds the hull to its line, so a rock met nose to nose would otherwise be driven along the
   * line in front of it.
   */
  SHOULDER_SLIP: 2.6,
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
 * Whether a resolved contact struck a blow: a hull that is already being carried clear of the rock
 * it touches takes none.
 */
export function contactStrikes(contact: ContactResult): boolean {
  return contact.impulse > 0;
}

/**
 * Whether a hull on a contour rail knocks `rock` off its line and rides on: one clearly lighter than
 * the hull. Any heavier rock it strikes ends the ride, and so does one fixed in place, however
 * small. Masses are those of `body.ts`, so a heavier kit or loadout shoulders bigger rocks. The
 * browser's look down the rail (`rideAhead`) asks this, and so does all that says what a ram did
 * (`ramOutcome`).
 */
export function hullShoulders(hull: ContactBody, rock: ContactBody): boolean {
  return rock.invMass > 0 && massShare(hull, rock) <= SHIP_CONTACT.SHOULDER_MASS_SHARE;
}

/** What `rock` weighs, as a share of the hull; endless for one fixed in place. */
function massShare(hull: ContactBody, rock: ContactBody): number {
  return hull.invMass / rock.invMass;
}

/** What a blow between a hull and a rock does, beside the momentum they trade. */
interface RamOutcome {
  /** A rail rider knocked the rock off its line and rides on (`hullShoulders`). */
  readonly shouldered: boolean;
  /** What the hull is charged, before the hold takes its share (`shareBlow`). */
  readonly damage: number;
  /** Whether the rock shatters. */
  readonly breaks: boolean;
}

/**
 * What the blow of `contact` between `hull` and `rock`, of `material`, does when the hull is or is
 * not `riding` a rail. Both of the server's ship-on-rock paths charge it, the browser's own hull
 * contacts show it and the pilot's forecast (`blowsAhead`) tells it before it lands.
 */
export function ramOutcome(
  hull: ContactBody,
  rock: ContactBody,
  material: { material?: AsteroidMaterial },
  riding: boolean,
  { deltaA, deltaB }: ContactResult
): RamOutcome {
  const harm = hullImpactDamage(deltaA);
  if (!riding || !hullShoulders(hull, rock)) {
    return { shouldered: false, damage: harm, breaks: rockBreaksOnImpact(material, deltaB) };
  }
  const give = Math.max(1, IMPACT.SHOULDER_GIVE * massShare(hull, rock));
  return {
    shouldered: true,
    damage: harm * IMPACT.SHOULDER_HARM,
    breaks: rockBreaksOnImpact(material, deltaB / give),
  };
}

/**
 * A rail rider that flew at `flown` has just struck `rock` with its shoulder: see that it slides off
 * the line to the side it lies on, at `SHOULDER_SLIP` or faster.
 */
function slideOff(hull: ContactBody, flown: Velocity, rock: ContactBody): void {
  const speed = Math.hypot(flown.x, flown.y);
  if (speed === 0) {
    return;
  }
  const dx = rock.position.x - hull.position.x;
  const dy = rock.position.y - hull.position.y;
  const side = flown.x * dy - flown.y * dx < 0 ? -1 : 1;
  const outX = (-flown.y / speed) * side;
  const outY = (flown.x / speed) * side;
  const short = SHIP_CONTACT.SHOULDER_SLIP - (rock.velocity.x * outX + rock.velocity.y * outY);
  if (short > 0) {
    rock.velocity.x += outX * short;
    rock.velocity.y += outY * short;
  }
}

/**
 * The speed a rail rider flying at `flown` keeps along its rail once the blows it shouldered have
 * left it at `struck`. The rail holds it to its line, so only the part along the line counts, and a
 * blow that would have thrown it back stops it.
 */
export function shoulderedSpeed(flown: Velocity, struck: Velocity): number {
  const speed = Math.hypot(flown.x, flown.y);
  return speed > 0 ? Math.max(0, (struck.x * flown.x + struck.y * flown.y) / speed) : 0;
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
 * `velocity` holds the hull's velocity as it met the rock on the way in (`velocityAtRocks`) and its
 * velocity after this rock's share of the blow on the way out; `rock` stands where it was on the tick the pose
 * was flown for, and takes its share in its velocity and spin. Neither body
 * moves. `ship` is the pilot's kit and mounted modules, which set its mass, and
 * `hull` is scratch.
 *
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
  pose: { position: Position; contourLock?: ContourLockState | null | undefined },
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
  const flown = { x: velocity.x, y: velocity.y };
  if (!resolveContact(hull, rock, IMPULSE_ONLY, out) || !contactStrikes(out)) {
    return 'none';
  }
  if (pose.contourLock && hullShoulders(hull, rock)) {
    slideOff(hull, flown, rock);
  }
  return bounced ? 'bounced' : 'missed';
}

/**
 * The velocity a flown pose met its rocks with: off a rail the one `before` the pose, since the pose
 * reports the velocity its bounces left, which is its pilot's own claim and widens what the server
 * lets the hull fly next. On a rail a blow changes no velocity until the next step, so the pose's own
 * is the one it flew to the rock with; the server has checked it against the step it covered, and a
 * hull that rides on is let fly no faster for its blows.
 */
export function velocityAtRocks(
  pose: { velocity: Velocity; contourLock?: ContourLockState | null | undefined },
  before: Velocity
): Velocity {
  return pose.contourLock ? pose.velocity : before;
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
