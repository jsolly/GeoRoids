/**
 * The crewmates who were just destroyed. A ship is out of the world for a fraction of a second and
 * then stands whole in Town Square, so without this a partner's death would pass between two glances:
 * the roster's red row, the mark where they fell, the call and its sound all read it from here. The
 * row is red only until they fly again, so it never says a pilot is gone who is not; the mark stays a
 * little longer, for the crew to find the place.
 */
import { SHIP } from '../../shared/constants/gameplay';
import type { Position } from '../../shared-types';
import type { Player } from '../entities/player/Player';

const TICKS_PER_SECOND = 60;
/** A destroyed pilot's wait for a new ship. */
const BACK_MS = (SHIP.RESPAWN_DELAY_FRAMES * 1000) / TICKS_PER_SECOND;
/** How long the place they fell is marked: that wait, then their new ship's spawn shield. */
const MARKED_MS = BACK_MS + (SHIP.INVINCIBILITY_DURATION_FRAMES * 1000) / TICKS_PER_SECOND;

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
      if (now - loss.at >= MARKED_MS) {
        this.losses.delete(id);
      }
    }
  }

  /** The wait for a destroyed crewmate, or null once they fly again. */
  wait(id: string, now: number): CrewReturn | null {
    const loss = this.flying.get(id) === false ? this.losses.get(id) : undefined;
    if (loss === undefined) {
      return null;
    }
    // The frame that shows them back may come late: the wait then stands at its end until it does.
    const left = Math.max(0, loss.at + BACK_MS - now);
    return { seconds: Math.max(1, Math.ceil(left / 1000)), remaining: left / BACK_MS };
  }

  /** Where a crewmate last fell, while it is marked. */
  placeOf(id: string): Position | undefined {
    return this.losses.get(id)?.position;
  }

  /** Every place a crewmate just fell. */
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
