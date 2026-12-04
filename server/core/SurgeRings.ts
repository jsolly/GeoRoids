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
  readonly actors: Pick<EntityManager, 'getAllEntities'>;
  readonly motion: Pick<PlayerMotionService, 'applyExternalImpulse'>;
}

interface ActiveRing {
  origin: Position;
  frames: number;
  radius: number;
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
    if (rock.phenomenon?.kind !== 'surge') {
      return;
    }
    const origin = { x: rock.position.x, y: rock.position.y };
    this.sequence += 1;
    this.rings.push({ origin, frames: 0, radius: 0, pushed: new Set() });
    this.ignitions.push({
      ringId: `${rock.id}:${this.sequence}`,
      asteroidId: rock.id,
      origin: { ...origin },
    });
  }

  /** One 60 Hz step: cost is live rings × live pilots, never the asteroid field. */
  advance(now: number): void {
    if (this.rings.length === 0) {
      return;
    }
    const pilots = this.inputs.actors.getAllEntities().filter(pushable);
    for (const ring of this.rings) {
      const previous = ring.radius;
      ring.frames += 1;
      ring.radius = surgeRingRadius(ring.frames);
      for (const pilot of pilots) {
        if (ring.pushed.has(pilot.id)) {
          continue;
        }
        const distance = Math.hypot(
          pilot.position.x - ring.origin.x,
          pilot.position.y - ring.origin.y
        );
        if (!surgeFrontCrosses(previous, ring.radius, distance, hullRadiusForKit(pilot.kitId))) {
          continue;
        }
        ring.pushed.add(pilot.id);
        pilot.velocity = surgePushVelocity(ring.origin, pilot.position, pilot.velocity);
        this.inputs.motion.applyExternalImpulse(pilot.id, now);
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

  /** The shared world paused or reset: no ring resumes later. */
  clear(): void {
    this.rings = [];
    this.ignitions = [];
  }
}

/** Live human pilots in free flight; bots steer their own velocity. */
function pushable(pilot: GameEntity): boolean {
  return (
    pilot.botRole === undefined &&
    pilot.health > 0 &&
    !pilot.exploding &&
    pilot.respawnTimer === undefined &&
    !pilot.furnaceTransit &&
    pilot.overlayHold !== true &&
    surgeMayPush(pilot.position)
  );
}
