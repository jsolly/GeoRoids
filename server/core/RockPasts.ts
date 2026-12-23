import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import type { AsteroidData, Position, Velocity } from '../../shared-types';

/**
 * A rock as it stood just before a pilot's blow turned it, its drag brought it
 * down to the belt's ceiling, or it left the belt. Its size and material never
 * change with any of them, so the row still tells them.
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
 * The courses rocks were on before a blow, a break or their settling, for as
 * long as a pilot may still be flying by one: a browser meets a rock where it
 * was heading until it hears otherwise, so a bounce off that course is honest
 * (`ContactCombat.poseContact`). Only those three touch the set, and each drops
 * the rocks nothing has happened to for `SHIP_CONTACT.MAX_REWIND_TICKS`.
 */
export class RockPasts {
  /** Oldest rock first: one something happens to moves to the end. */
  private readonly pasts = new Map<string, RockPast[]>();

  /** `frame` reads the world's current simulation tick. */
  constructor(private readonly frame: () => number) {}

  /** `rock` is about to leave the course its row holds, at a bounce pilot `struckBy` felt if given. */
  note(rock: AsteroidData, struckBy?: string): void {
    this.keep({
      rock,
      frame: this.frame(),
      position: { ...rock.position },
      velocity: { ...rock.velocity },
      angularVelocity: rock.angularVelocity,
      struckBy,
    });
  }

  /**
   * This frame's drag brought `rock` down to the belt's drift ceiling from
   * `speed`. The row at the ceiling no longer says how fast it came, so running
   * it back would meet a late pose with a slower rock than its browser did.
   */
  settled(rock: AsteroidData, speed: number): void {
    const scale = speed / Math.hypot(rock.velocity.x, rock.velocity.y);
    const velocity = { x: rock.velocity.x * scale, y: rock.velocity.y * scale };
    this.keep({
      rock,
      frame: this.frame() - 1,
      position: { x: rock.position.x - velocity.x, y: rock.position.y - velocity.y },
      velocity,
      angularVelocity: rock.angularVelocity,
    });
  }

  private keep(past: RockPast): void {
    for (const [id, pasts] of this.pasts) {
      const last = pasts.at(-1);
      if (last && this.recent(last)) {
        break;
      }
      this.pasts.delete(id);
    }
    const { id } = past.rock;
    const kept = (this.pasts.get(id) ?? []).filter((earlier) => this.recent(earlier));
    kept.push(past);
    this.pasts.delete(id);
    this.pasts.set(id, kept);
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
