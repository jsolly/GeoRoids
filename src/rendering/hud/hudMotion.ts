import { localHit } from '../localHit';
import { spillForce } from './cargoSpill';
import type { HudModel } from './hudModel';

/** A gauge's lost share keeps glowing this long before it drains away. */
const TRAIL_HOLD_MS = 380;
/** Then it drains at this share of the full bar per second. */
const TRAIL_DRAIN_PER_S = 0.9;
const HIT_FLASH_MS = 220;
/** A hit's light sweep crosses the pilot panel in this long. */
const SWEEP_MS = 520;
/** Losing this share of the hull at once alarms the panel at full strength; less, by its share. */
const FULL_ALARM = 0.2;
/** Points roll up to a new balance over this long. */
export const ROLL_MS = 650;
const EVENT_IN_MS = 260;
const TOAST_IN_MS = 220;
/** The pilot panel's status row unfolds and folds over this long. */
const STATUS_MS = 180;

/** A gauge's just-lost share: it glows where it was for a moment, then drains away. */
class LossTrail {
  private level = Number.NaN;
  private lostAt = Number.NEGATIVE_INFINITY;
  share = 0;

  /** `lost` says this fall is a loss; any other fall, such as banking, takes the trail with it. */
  observe(level: number, lost: boolean, elapsed: number, now: number): void {
    if (Number.isNaN(this.level)) {
      this.share = level;
    } else if (lost) {
      // Keep the larger of an unfinished trail and the share we just had.
      this.share = Math.max(this.share, this.level);
      this.lostAt = now;
    } else if (now - this.lostAt > TRAIL_HOLD_MS) {
      this.share -= (TRAIL_DRAIN_PER_S * elapsed) / 1000;
    }
    if (this.lostAt === Number.NEGATIVE_INFINITY) {
      this.share = level;
    }
    if (this.share <= level) {
      this.share = level;
      this.lostAt = Number.NEGATIVE_INFINITY;
    }
    this.level = level;
  }

  reset(): void {
    this.level = Number.NaN;
    this.share = 0;
    this.lostAt = Number.NEGATIVE_INFINITY;
  }
}

/**
 * The HUD's short-lived motion: what the hull and the hold just lost and the flash of the hit, the
 * points roll, and the slide-in of events and notices. It watches the model frame to frame and keeps
 * only a few numbers, so it never allocates on a steady frame.
 */
export class HudMotion {
  private readonly hull = new LossTrail();
  private readonly hold = new LossTrail();
  private hitForce = 0;
  private lastNow = Number.NaN;
  private shownPoints = Number.NaN;
  private rollFrom = 0;
  private rollTo = 0;
  private rollAt = Number.NEGATIVE_INFINITY;
  private status = 0;
  private eventId: string | null = null;
  private eventAt = Number.NEGATIVE_INFINITY;
  private toast: string | null = null;
  private toastAt = Number.NEGATIVE_INFINITY;

  /**
   * `heldPoints` are rewards still flying toward the counter (`HudFx`): the counter rolls to the
   * balance without them, and on to the full balance as each one lands.
   */
  observe(model: HudModel, now: number, heldPoints = 0): void {
    const { pilot } = model;
    const balance = pilot.points - heldPoints;
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    this.hull.observe(pilot.health / pilot.maxHealth, localHit.freshHull > 0, elapsed, now);
    this.hold.observe(pilot.cargo / pilot.cargoCapacity, localHit.freshOre > 0, elapsed, now);
    if (localHit.at() === now) {
      this.hitForce = Math.max(
        localHit.hullAt === now ? Math.min(1, localHit.hull / pilot.maxHealth / FULL_ALARM) : 0,
        localHit.oreAt === now ? spillForce(localHit.ore) : 0
      );
    }

    if (Number.isNaN(this.shownPoints)) {
      this.shownPoints = balance;
      this.rollFrom = balance;
      this.rollTo = balance;
    } else if (balance !== this.rollTo) {
      this.rollFrom = this.shownPoints;
      this.rollTo = balance;
      this.rollAt = now;
    }
    const t = Math.min(1, (now - this.rollAt) / ROLL_MS);
    const eased = 1 - (1 - t) ** 3;
    this.shownPoints = this.rollFrom + (this.rollTo - this.rollFrom) * eased;

    const working = pilot.tow !== null || pilot.abilityActive || pilot.abilityCooldown > 0;
    const turn = elapsed / STATUS_MS;
    this.status += Math.max(-turn, Math.min(turn, Number(working) - this.status));

    const event = model.events[0];
    const eventId = event ? event.id : null;
    if (eventId !== this.eventId) {
      this.eventId = eventId;
      this.eventAt = now;
    }
    if (model.toast !== this.toast) {
      this.toast = model.toast;
      this.toastAt = now;
    }
  }

  /** The hull share still glowing as just-lost damage. */
  hullTrail(): number {
    return this.hull.share;
  }

  /** The share of the hold still glowing as just spilled. */
  oreTrail(): number {
    return this.hold.share;
  }

  /** 0..1 white flash on the ore bar right after a spill. */
  spillFlash(now: number): number {
    const t = (now - localHit.oreAt) / HIT_FLASH_MS;
    return t >= 0 && t < 1 ? (1 - t) ** 2 : 0;
  }

  /** 0..1 white flash on the hull right after a hit. */
  hitFlash(now: number): number {
    const t = (now - localHit.hullAt) / HIT_FLASH_MS;
    return t >= 0 && t < 1 ? (1 - t) ** 2 : 0;
  }

  /** 0..1 progress of the light sweep a heavy hit sends across the pilot panel; -1 when none. */
  hitSweep(now: number): number {
    const t = (now - localHit.at()) / SWEEP_MS;
    return this.hitForce >= 0.6 && t >= 0 && t < 1 ? t : -1;
  }

  /** 0..1 rim alert as strong as the blow, lingering a little longer than the flash. */
  hitAlert(now: number): number {
    const t = (now - localHit.at()) / (HIT_FLASH_MS * 2.5);
    return t >= 0 && t < 1 ? (1 - t) * this.hitForce : 0;
  }

  /** The points figure as it rolls toward the real balance. */
  points(): number {
    return Math.round(this.shownPoints);
  }

  /** 0..1 how far the pilot panel's status row (the tow, or a tool at work) is open. */
  statusRow(): number {
    return this.status;
  }

  /** 0..1 slide-in of the current top event. */
  eventIn(now: number): number {
    return Math.min(1, Math.max(0, (now - this.eventAt) / EVENT_IN_MS));
  }

  /** 0..1 fade-in of the current notice. */
  toastIn(now: number): number {
    return Math.min(1, Math.max(0, (now - this.toastAt) / TOAST_IN_MS));
  }

  reset(): void {
    this.hull.reset();
    this.hold.reset();
    this.lastNow = Number.NaN;
    this.shownPoints = Number.NaN;
    this.status = 0;
    this.eventId = null;
    this.toast = null;
  }
}
