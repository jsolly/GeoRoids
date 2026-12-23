import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import type { AsteroidData, Position, Velocity } from '../../shared-types';

/**
 * A rock as it stood just before a pilot's blow turned it or it left the belt.
 * Its size and material never change with either, so the row still tells them.
 */
export interface RockPast {
  readonly rock: AsteroidData;
  /** The frame it stood so. */
  readonly frame: number;
  readonly position: Position;
  readonly velocity: Velocity;
  readonly angularVelocity: number;
  /** The pilot whose own bounce ended this course; absent when no browser felt what did. */
  readonly struckBy?: string | undefined;
}

/**
 * The courses rocks were on before a blow or a break, for as long as a pilot
 * may still be flying by one: a browser meets a rock where it was heading until
 * it hears otherwise, so a bounce off that course is honest
 * (`ContactCombat.poseContact`). Only a blow or a removal touches the set, and
 * each drops the rocks nothing has happened to for `SHIP_CONTACT.MAX_REWIND_TICKS`.
 */
export class RockPasts {
  /** Oldest rock first: one something happens to moves to the end. */
  private readonly pasts = new Map<string, RockPast[]>();

  /** `frame` reads the world's current simulation tick. */
  constructor(private readonly frame: () => number) {}

  /** `rock` is about to leave the course its row holds, at a bounce pilot `struckBy` felt if given. */
  note(rock: AsteroidData, struckBy?: string): void {
    for (const [id, pasts] of this.pasts) {
      const last = pasts.at(-1);
      if (last && this.recent(last)) {
        break;
      }
      this.pasts.delete(id);
    }
    const kept = (this.pasts.get(rock.id) ?? []).filter((past) => this.recent(past));
    kept.push({
      rock,
      frame: this.frame(),
      position: { ...rock.position },
      velocity: { ...rock.velocity },
      angularVelocity: rock.angularVelocity,
      struckBy,
    });
    this.pasts.delete(rock.id);
    this.pasts.set(rock.id, kept);
  }

  /** The courses rock `id` left that pilot `actorId`, who knows their own bounces, may not know it left. */
  unheardBy(actorId: string, id: string): readonly RockPast[] {
    return (this.pasts.get(id) ?? []).filter(
      (past) => past.struckBy !== actorId && this.recent(past)
    );
  }

  clear(): void {
    this.pasts.clear();
  }

  private recent(past: RockPast): boolean {
    return this.frame() - past.frame <= SHIP_CONTACT.MAX_REWIND_TICKS;
  }
}
