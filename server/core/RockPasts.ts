import { MAX_CATCH_UP_TICKS } from '../../shared/gameClock';
import { type DriftingRock, driftRock } from '../../shared/physics/rockStep';
import { LINK_HOLD_TICKS } from '../../shared/playerMotion';
import type { AsteroidData, Position, Velocity } from '../../shared-types';

/** A rock where a course has it on one frame. Its size and material never change with a turn, so its row still tells them. */
export interface RockCourse {
  readonly rock: AsteroidData;
  /** The frame the rest of this says where the rock stood. */
  readonly frame: number;
  /** The first tick the rock was no longer on it. */
  readonly left: number;
  readonly position: Position;
  readonly velocity: Velocity;
  readonly angularVelocity: number;
}

/**
 * How far news of a rock may be from the tick a page flies: a page that has not heard of a turn
 * flies on with the old course this long after it, and one that owes steps still flies them, this
 * many at most, after hearing of the new one.
 */
const NEWS_TICKS = MAX_CATCH_UP_TICKS;
/** The oldest end of a course a pose read now can still have met. */
const KEPT_TICKS = NEWS_TICKS + LINK_HOLD_TICKS;
/** Two courses at one velocity that run this close are one: a rock at rest against another. */
const SAME_COURSE_PX = 0.01;

/**
 * The courses rocks were on before something turned them, they broke or they settled, for as long
 * as a pose flown by one may still arrive: a browser meets a rock where it was heading until it
 * hears otherwise, so a bounce off that course is honest (`ContactCombat.poseContact`). The pilot
 * who struck the rock counts too: their browser leaves it wherever its own blow did, which is not
 * quite where the server's repeat of it does. Only those events touch the set
 * (`AsteroidManager.turn`), and each drops the rocks nothing has happened to since.
 */
export class RockPasts {
  /** Oldest rock first: one something happens to moves to the end. */
  private readonly pasts = new Map<string, RockCourse[]>();

  /** `frame` reads the world's current simulation tick. */
  constructor(private readonly frame: () => number) {}

  /**
   * `rock` leaves the course its row holds on tick `left`: now, or earlier when a pose flown for
   * then has just told of a blow. Whatever it was on after that tick, it now was not.
   */
  note(rock: AsteroidData, left = this.frame()): void {
    this.keep({ ...this.current(rock), left });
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
      left: this.frame(),
      position: { x: rock.position.x - velocity.x, y: rock.position.y - velocity.y },
      velocity,
      angularVelocity: rock.angularVelocity,
    });
  }

  private current(rock: AsteroidData): RockCourse {
    return {
      rock,
      frame: this.frame(),
      left: Number.POSITIVE_INFINITY,
      position: { ...rock.position },
      velocity: { ...rock.velocity },
      angularVelocity: rock.angularVelocity,
    };
  }

  private keep(past: RockCourse): void {
    const oldest = this.frame() - KEPT_TICKS;
    for (const [id, pasts] of this.pasts) {
      if ((pasts.at(-1)?.frame ?? oldest) > oldest) {
        break;
      }
      this.pasts.delete(id);
    }
    const { id } = past.rock;
    const kept = (this.pasts.get(id) ?? []).map((earlier) =>
      earlier.left > past.left ? { ...earlier, left: past.left } : earlier
    );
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

  /**
   * The course the rock in `row` was on at `tick`. The one it is on now, run back past the turn that
   * began it, would have it come through places it never was.
   */
  courseOn(tick: number, row: AsteroidData): RockCourse {
    return this.pasts.get(row.id)?.find((past) => tick < past.left) ?? this.current(row);
  }

  /**
   * The courses a browser flying `tick` may have rock `id` on: any it left no longer before than news
   * of a turn may take, and none it took up so long after that no page could have heard of it yet.
   * The last is the one `row` holds now, while the rock is there. A course run back past the turn
   * that began it would say the rock came faster and from further away than it ever did.
   */
  coursesAt(tick: number, id: string, row: AsteroidData | undefined): RockCourse[] {
    const courses: RockCourse[] = [];
    let began = Number.NEGATIVE_INFINITY;
    for (const past of this.pasts.get(id) ?? []) {
      if (past.frame >= tick - NEWS_TICKS && began <= tick + NEWS_TICKS) {
        courses.push(past);
      }
      began = past.frame;
    }
    if (row && began <= tick + NEWS_TICKS) {
      courses.push(this.current(row));
    }
    return courses;
  }

  clear(): void {
    this.pasts.clear();
  }
}

/** Puts `out` where free drift has a rock on `course` on `tick`. */
export function driftTo(out: DriftingRock, course: RockCourse, tick: number): void {
  const { position, velocity } = course;
  out.position.x = position.x;
  out.position.y = position.y;
  out.velocity.x = velocity.x;
  out.velocity.y = velocity.y;
  out.angularVelocity = course.angularVelocity;
  out.fragment = course.rock.fragment;
  driftRock(out, tick - course.frame);
}

/** Whether `later` only carries `earlier` on, so it tells everything `earlier` did. */
function sameCourse(earlier: RockCourse, later: RockCourse): boolean {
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
