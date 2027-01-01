import { hullRadiusForKit } from '../../shared/shipKits';
import {
  SURGE_LIFETIME_FRAMES,
  surgeFrontCrosses,
  surgeMayPush,
  surgePushVelocity,
  surgeRingRadius,
} from '../../shared/surgeRock';
import type { AsteroidData, Position, SurgeRingEvent } from '../../shared-types';
import type { EntityManager, GameEntity } from './EntityManager';
import type { PlayerMotionService } from './PlayerMotionService';

interface SurgeRingInputs {
  readonly actors: Pick<EntityManager, 'getHumanPlayers'>;
  readonly motion: Pick<PlayerMotionService, 'kick'>;
}

interface ActiveRing {
  origin: Position;
  frames: number;
  pushed: Set<string>;
}

/**
 * Transient rings released by broken surge rocks. Each frame the front sweeps
 * outward and pushes every eligible pilot it crosses, once per ring. Rings live
 * only in memory: they are never checkpointed and clear when the world pauses.
 */
export class SurgeRings {
  private rings: ActiveRing[] = [];
  private ignitions: SurgeRingEvent[] = [];
  private sequence = 0;

  constructor(private readonly inputs: SurgeRingInputs) {}

  /** Called for every destroyed rock; only a surge rock releases a ring. */
  ignite(rock: AsteroidData): void {
    if (rock.surge !== true) {
      return;
    }
    const origin = { x: rock.position.x, y: rock.position.y };
    this.sequence += 1;
    this.rings.push({ origin, frames: 0, pushed: new Set() });
    this.ignitions.push({
      ringId: `${rock.id}:${this.sequence}`,
      asteroidId: rock.id,
      origin: { ...origin },
    });
  }

  /**
   * One 60 Hz step: cost is live rings × live pilots, never the asteroid field.
   * The motion service refuses an impulse for a dead, exploding or respawning
   * ship, so only ride and rim rules are decided here.
   */
  advance(now: number): void {
    if (this.rings.length === 0) {
      return;
    }
    const pilots = this.inputs.actors.getHumanPlayers().filter(pushable);
    for (const ring of this.rings) {
      const previous = surgeRingRadius(ring.frames);
      ring.frames += 1;
      const radius = surgeRingRadius(ring.frames);
      for (const pilot of pilots) {
        if (ring.pushed.has(pilot.id)) {
          continue;
        }
        const distance = Math.hypot(
          pilot.position.x - ring.origin.x,
          pilot.position.y - ring.origin.y
        );
        if (!surgeFrontCrosses(previous, radius, distance, hullRadiusForKit(pilot.kitId))) {
          continue;
        }
        ring.pushed.add(pilot.id);
        const pushed = surgePushVelocity(ring.origin, pilot.position, pilot.velocity);
        this.inputs.motion.kick(pilot.id, now, {
          x: pushed.x - pilot.velocity.x,
          y: pushed.y - pilot.velocity.y,
        });
      }
    }
    this.rings = this.rings.filter((ring) => ring.frames < SURGE_LIFETIME_FRAMES);
  }

  /** Rings released since the last broadcast, for nearby pilots to draw. */
  drainIgnitions(): SurgeRingEvent[] {
    const drained = this.ignitions;
    this.ignitions = [];
    return drained;
  }

  /** The shared world paused or was cleared: no ring resumes later. */
  clear(): void {
    this.rings = [];
    this.ignitions = [];
  }
}

/**
 * Pilots flying under their own control, clear of the rim. A contour-bridge
 * glide is server-owned, and the impulse would end it (`contourTransit`). An
 * open map or tool picker holds the ship still; furnace travel holds it the same
 * way for the whole ride (`FurnaceTravelManager.start` sets the hold and it
 * cannot be released mid-ride), so this one rule also keeps riders in place.
 */
function pushable(pilot: GameEntity): boolean {
  return !pilot.contourTransit && pilot.overlayHold !== true && surgeMayPush(pilot.position);
}
