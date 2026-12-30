/**
 * The pilot's own ship being destroyed, and their new one standing in Town Square a fraction of a
 * second later. The call over the wreck, the line that says where they are, the hull gauge that fills
 * and the crew arrows that pulse all run on this one clock, so they come one after the other.
 */
import type { Player } from '../entities/player/Player';
import { destroyed } from './crewLosses';
import { localHit } from './localHit';

/** The call stands this long, over the cut to Town Square, and never less than its own way out. */
const LOST_MS = 1400;
/** What a call or a line takes to leave the screen. */
export const LEAVE_MS = 200;
/** The line that says where they are, after it. */
const BACK_MS = 1700;
/** The new hull's gauge fills over this long from the moment it stands there. */
const FILL_MS = 900;
/** The arrows to the crew pulse once, over this long, as the line comes up. */
const PULSE_MS = 900;

/** What is said of the loss now: when it came up, and when it is gone. */
interface OwnLossCall {
  readonly kind: 'lost' | 'back';
  readonly since: number;
  /** Unknown while the wait for a new ship lasts. */
  readonly ends: number;
}

/** One pulse of the arrows to the crew: how strong its ring is, how far out, and how far they swell. */
export interface CrewPulse {
  readonly light: number;
  readonly out: number;
  readonly swell: number;
}

class OwnLoss {
  /** The ore that went with the ship. */
  ore = 0;
  /** Whether they had a ship at the last frame, or null before the first. */
  private flying: boolean | null = null;
  private lostAt = Number.NEGATIVE_INFINITY;
  private returnedAt = Number.NEGATIVE_INFINITY;

  /** Read this frame's ship; `drawGame` calls it once `localHit` has read the blow. */
  observe(local: Player, now: number): void {
    const lost = destroyed(local);
    if (lost && this.flying === true) {
      this.lostAt = now;
      this.ore = 0;
    } else if (!lost && this.waiting()) {
      this.returnedAt = now;
    }
    if (lost && this.waiting()) {
      // The hold empties up to a snapshot after the hull does.
      this.ore = Math.max(this.ore, Math.round(localHit.ore));
    }
    this.flying = !lost;
  }

  call(now: number): OwnLossCall | null {
    if (this.lostAt === Number.NEGATIVE_INFINITY) {
      return null;
    }
    const ends = this.waiting()
      ? Number.POSITIVE_INFINITY
      : Math.max(this.lostAt + LOST_MS, this.returnedAt + LEAVE_MS);
    if (now < ends) {
      return { kind: 'lost', since: this.lostAt, ends };
    }
    return now < ends + BACK_MS ? { kind: 'back', since: ends, ends: ends + BACK_MS } : null;
  }

  /** 0..1 how much of what the new hull holds its gauge shows yet. */
  hullFill(now: number, moves: boolean): number {
    const t = (now - this.returnedAt) / FILL_MS;
    return moves && t < 1 ? 1 - (1 - t) ** 2 : 1;
  }

  /** The one pulse of the arrows to the crew, or null. With motion off it only lights and fades. */
  crewPulse(now: number, moves: boolean): CrewPulse | null {
    const call = this.call(now);
    const t = call?.kind === 'back' ? (now - call.since) / PULSE_MS : 1;
    if (t >= 1) {
      return null;
    }
    return moves
      ? { light: 1 - t * t, out: 1 - (1 - t) ** 2, swell: Math.sin(t * Math.PI) }
      : { light: 1 - t * t, out: 0.3, swell: 0 };
  }

  reset(): void {
    this.ore = 0;
    this.flying = null;
    this.lostAt = Number.NEGATIVE_INFINITY;
    this.returnedAt = Number.NEGATIVE_INFINITY;
  }

  /** Between the loss and the new ship. */
  private waiting(): boolean {
    return this.lostAt > this.returnedAt;
  }
}

export const ownLoss = new OwnLoss();
