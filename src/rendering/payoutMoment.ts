import type { Position } from '../../shared-types';

/** The glow is up this soon after the first of a payout lands in the furnace. */
const RISE_MS = 140;
/** It sinks to this share while the figure counts, then back to nothing once the figure leaves. */
const HELD = 0.55;
const SETTLE_MS = 700;
const FADE_MS = 900;
/** Two readings of one place, in world units. */
const SAME_PLACE = 40;

/**
 * The furnace payout the HUD is telling now: where it was paid and how rich it is. The HUD writes
 * it, and never lights the world itself; the hearth that paid reads it and flares, so the floor and
 * the hulls round it wear the haul's light for as long as the figure stands.
 */
class PayoutMoment {
  private readonly position = { x: 0, y: 0 };
  private richness = 0;
  private bornAt = Number.NEGATIVE_INFINITY;
  private endedAt = Number.NEGATIVE_INFINITY;

  /** A furnace at `position` is paying the local pilot; `richness` is 0..1. Called every frame of it. */
  tell(position: Position, richness: number, bornAt: number, now: number): void {
    this.position.x = position.x;
    this.position.y = position.y;
    this.richness = richness;
    this.bornAt = bornAt;
    this.endedAt = now;
  }

  /** 0..1 how brightly the furnace at `position` answers the payout. */
  glowAt(position: Position, now: number): number {
    const over = 1 - Math.max(0, now - this.endedAt) / FADE_MS;
    const age = now - this.bornAt;
    if (
      over <= 0 ||
      age < 0 ||
      Math.hypot(position.x - this.position.x, position.y - this.position.y) > SAME_PLACE
    ) {
      return 0;
    }
    const settled = Math.min(1, Math.max(0, age - RISE_MS) / SETTLE_MS);
    return this.richness * Math.min(1, age / RISE_MS) * (1 - (1 - HELD) * settled) * over;
  }

  reset(): void {
    this.bornAt = Number.NEGATIVE_INFINITY;
    this.endedAt = Number.NEGATIVE_INFINITY;
  }
}

export const payoutMoment = new PayoutMoment();
