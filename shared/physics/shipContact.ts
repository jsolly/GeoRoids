import type { AsteroidBoost, AsteroidPhenomenon, ShipKitId } from '../../shared-types';
import type { Separation } from './body';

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

/** How a client-flown hull is pushed clear of the rock it hit. */
export const FLOWN_HULL_SEPARATION: Separation = {
  fraction: 1,
  maxPush: SHIP_CONTACT.HULL_PUSH_PER_TICK,
};

/**
 * The server checks a pose against rocks without moving either body: the
 * browser owns where its hull ends up, and the rock keeps the position the
 * server already gave it.
 */
export const POSE_CONTACT: Separation = { fraction: 0, maxPush: 0 };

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
