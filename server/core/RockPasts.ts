import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { LINK_HOLD_TICKS } from '../../shared/playerMotion';
import type { AsteroidData, Position, Velocity } from '../../shared-types';

/**
 * A rock as it stood just before something turned it, its drag brought it down
 * to the belt's ceiling, or it left the belt. Its size and material never
 * change with any of them, so the row still tells them.
 */
export interface RockPast {
  readonly rock: AsteroidData;
  /** The frame it stood so. */
  readonly frame: number;
  readonly position: Position;
  readonly velocity: Velocity;
  readonly angularVelocity: number;
}

/** The oldest end of a course a pose read now can still have met. */
const KEPT_TICKS = SHIP_CONTACT.MAX_REWIND_TICKS + LINK_HOLD_TICKS;
/** Two courses at one velocity that run this close are one: a rock at rest against another. */
const SAME_COURSE_PX = 0.01;

/**
 * The courses rocks were on before a ship's blow, another rock's, a break or
 * their settling, for as long as a pose flown by one may still arrive: a
 * browser meets a rock where it was heading until it hears otherwise, so a
 * bounce off that course is honest (`ContactCombat.poseContact`). The pilot who
 * struck the rock counts too: their browser leaves it wherever its own blow
 * did, which is not quite where the server's repeat of it does. Only those
 * events touch the set, and each drops the rocks nothing has happened to since.
 */
export class RockPasts {
  /** Oldest rock first: one something happens to moves to the end. */
  private readonly pasts = new Map<string, RockPast[]>();

  /** `frame` reads the world's current simulation tick. */
  constructor(private readonly frame: () => number) {}

  /** `rock` is about to leave the course its row holds. */
  note(rock: AsteroidData): void {
    this.keep({
      rock,
      frame: this.frame(),
      position: { ...rock.position },
      velocity: { ...rock.velocity },
      angularVelocity: rock.angularVelocity,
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
    const oldest = this.frame() - KEPT_TICKS;
    for (const [id, pasts] of this.pasts) {
      if ((pasts.at(-1)?.frame ?? oldest) > oldest) {
        break;
      }
      this.pasts.delete(id);
    }
    const { id } = past.rock;
    const kept = this.pasts.get(id) ?? [];
    while ((kept[0]?.frame ?? past.frame) <= oldest) {
      kept.shift();
    }
    const last = kept.at(-1);
    if (last && sameCourse(last, past)) {
      kept.pop();
    }
    kept.push(past);
    this.pasts.delete(id);
    this.pasts.set(id, kept);
  }

  /** The courses rock `id` left that a browser flying tick `flownFor` may not have heard it left. */
  unheardAt(flownFor: number, id: string): readonly RockPast[] {
    const from = flownFor - SHIP_CONTACT.MAX_REWIND_TICKS;
    return (this.pasts.get(id) ?? []).filter((past) => past.frame >= from);
  }

  clear(): void {
    this.pasts.clear();
  }
}

/** Whether `later` only carries `earlier` on, so it tells everything `earlier` did. */
function sameCourse(earlier: RockPast, later: RockPast): boolean {
  const ticks = later.frame - earlier.frame;
  const { velocity } = earlier;
  return (
    later.velocity.x === velocity.x &&
    later.velocity.y === velocity.y &&
    Math.hypot(
      later.position.x - earlier.position.x - velocity.x * ticks,
      later.position.y - earlier.position.y - velocity.y * ticks
    ) <= SAME_COURSE_PX
  );
}
