/**
 * The crewmates who were just destroyed. A ship is out of the world for a fraction of a second and
 * then stands whole in Town Square, so without this a partner's death would pass between two glances:
 * the roster's red row, the mark where they fell, the call and its sound all read it from here.
 */
import { SHIP } from '../../shared/constants/gameplay';
import type { Position } from '../../shared-types';
import type { Player } from '../entities/player/Player';

const TICKS_PER_SECOND = 60;
/** Until a destroyed pilot is back in the fight: the wait for a new ship, then its spawn shield. */
const BACK_MS =
  ((SHIP.RESPAWN_DELAY_FRAMES + SHIP.INVINCIBILITY_DURATION_FRAMES) * 1000) / TICKS_PER_SECOND;
/** The place they fell stays marked this long: their wreck and their ore lie there. */
const MARK_MS = 9000;

interface CrewLoss {
  readonly id: string;
  readonly name: string;
  /** Where the ship came apart. */
  readonly position: Position;
  readonly at: number;
  /** Seen to happen, rather than found that way on joining. */
  readonly witnessed: boolean;
}

/** What is left of the wait for a destroyed crewmate. */
export interface CrewReturn {
  seconds: number;
  /** 0..1 of the wait still to go. */
  remaining: number;
}

/** Out of the world: no hull, and no crewmate can revive them. */
export function destroyed({ ship }: Player): boolean {
  return (
    (ship.downedUntil === null || ship.downedUntil === 0) && (ship.exploding || ship.health <= 0)
  );
}

class CrewLosses {
  private readonly losses = new Map<string, CrewLoss>();
  /** Everyone in the crew at the last frame, and whether they were flying. */
  private readonly flying = new Map<string, boolean>();

  observe(crew: readonly Player[], now: number): void {
    const present = new Set(crew.map(({ id }) => id));
    for (const id of this.flying.keys()) {
      if (!present.has(id)) {
        this.flying.delete(id);
      }
    }
    for (const player of crew) {
      const lost = destroyed(player);
      const before = this.flying.get(player.id);
      if (lost && before !== false) {
        const { x, y } = player.ship.position;
        this.losses.set(player.id, {
          id: player.id,
          name: player.name,
          position: { x, y },
          at: now,
          witnessed: before === true,
        });
      }
      this.flying.set(player.id, !lost);
    }
    for (const [id, loss] of this.losses) {
      if (now - loss.at >= MARK_MS) {
        this.losses.delete(id);
      }
    }
  }

  /** The wait for a destroyed crewmate, or null once they are back in the fight. */
  wait(id: string, now: number): CrewReturn | null {
    const loss = this.losses.get(id);
    const left = loss === undefined ? 0 : loss.at + BACK_MS - now;
    return left > 0 ? { seconds: Math.ceil(left / 1000), remaining: left / BACK_MS } : null;
  }

  /** Where a crewmate last fell, while the place is still marked. */
  placeOf(id: string): Position | undefined {
    return this.losses.get(id)?.position;
  }

  /** Every place a crewmate fell, while the place is still marked. */
  marks(): Iterable<CrewLoss> {
    return this.losses.values();
  }

  /** The crewmate whose loss was seen on this frame, if any. */
  fresh(now: number): CrewLoss | undefined {
    return [...this.losses.values()].find((loss) => loss.witnessed && loss.at === now);
  }

  reset(): void {
    this.losses.clear();
    this.flying.clear();
  }
}

export const crewLosses = new CrewLosses();
