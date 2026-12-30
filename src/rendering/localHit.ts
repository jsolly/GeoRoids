/**
 * What the last blow took from the local pilot. The hold takes a blow before the hull does, so a
 * laden ship can lose 250 ore and no hull at all; both losses are one hit here, and the scene, the
 * mix and the HUD all read them from this one place, so neither can happen without being shown.
 */
import type { Player } from '../entities/player/Player';

/** Below this share of the hull the damage is critical: the HUD's strike and the hull alarm share it. */
export const HULL_CRITICAL = 0.35;
/** Blows closer together than this are one hit with one figure. */
const MERGE_MS = 420;
/** What the hold still passes to a furnace after the hull has left its intake, in points. */
const BANKING_SLACK = 1;

export class LocalHit {
  /** When the hull and the hold last lost something. */
  hullAt = Number.NEGATIVE_INFINITY;
  oreAt = Number.NEGATIVE_INFINITY;
  /** What the last hit took from each; a gauge it left alone counts nothing. */
  hull = 0;
  ore = 0;
  /** What this frame alone took. */
  freshHull = 0;
  freshOre = 0;
  /** When this ship was last struck. */
  private struckAt = Number.NEGATIVE_INFINITY;
  /** Whether their ship was destroyed or down when last read. */
  private lost = false;
  private health = Number.NaN;
  private fullHealth = Number.NaN;
  private cargo = Number.NaN;
  private points = Number.NaN;

  /** Read this frame's losses; `drawGame` calls it before the scene is built. */
  observe(local: Pick<Player, 'ship' | 'cargo' | 'score'>, now: number): void {
    const { ship } = local;
    this.freshHull = 0;
    this.freshOre = 0;
    const lost = ship.exploding || ship.health <= 0;
    if (this.lost && !lost) {
      // A new ship bears no marks: what the last one lost, its cargo too, ends with it.
      this.forget();
      this.health = ship.health;
      this.cargo = local.cargo;
    }
    this.lost = lost;
    if (ship.maxHealth !== this.fullHealth) {
      // Another hull was fitted: what it holds when full is where its losses are counted from.
      this.health = ship.health;
      this.fullHealth = ship.maxHealth;
    }
    if (ship.health < this.health) {
      this.freshHull = this.health - ship.health;
      this.hullAt = now;
    }
    // Ore that turned into points went into a furnace; the rest of a fall was spilled.
    const banked = Math.max(0, local.score - this.points);
    const spilled = this.cargo - local.cargo - banked;
    if (spilled > BANKING_SLACK) {
      this.freshOre = spilled;
      this.oreAt = now;
    }
    if (this.freshHull > 0 || this.freshOre > 0) {
      const same = now - this.struckAt < MERGE_MS;
      this.hull = (same ? this.hull : 0) + this.freshHull;
      this.ore = (same ? this.ore : 0) + this.freshOre;
      this.struckAt = now;
    }
    this.health = ship.health;
    this.cargo = local.cargo;
    this.points = local.score;
  }

  /** When the ship they fly now was last struck. */
  at(): number {
    return this.struckAt;
  }

  private forget(): void {
    this.struckAt = Number.NEGATIVE_INFINITY;
    this.hullAt = Number.NEGATIVE_INFINITY;
    this.oreAt = Number.NEGATIVE_INFINITY;
    this.hull = 0;
    this.ore = 0;
  }

  reset(): void {
    this.forget();
    this.freshHull = 0;
    this.freshOre = 0;
    this.lost = false;
    this.health = Number.NaN;
    this.fullHealth = Number.NaN;
    this.cargo = Number.NaN;
    this.points = Number.NaN;
  }
}

export const localHit = new LocalHit();
