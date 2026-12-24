import type { HudModel } from './hudModel';

/** The hull's lost share keeps glowing this long before it drains away. */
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

/**
 * The HUD's short-lived motion: the hull's damage trail and hit flash, the points roll, and the
 * slide-in of events and notices. It watches the model frame to frame and keeps
 * only a few numbers, so it never allocates on a steady frame.
 */
export class HudMotion {
  private health = Number.NaN;
  private trail = 0;
  private hitAt = Number.NEGATIVE_INFINITY;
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
    const ratio = pilot.health / pilot.maxHealth;
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    if (Number.isNaN(this.health) || !pilot.alive) {
      this.trail = ratio;
    } else if (ratio < this.health - 1e-6) {
      // Keep the larger of an unfinished trail and the hull we just had.
      this.trail = Math.max(this.trail, this.health);
      this.hitForce = Math.min(1, (this.health - ratio) / FULL_ALARM);
      this.hitAt = now;
    } else if (now - this.hitAt > TRAIL_HOLD_MS) {
      this.trail = Math.max(ratio, this.trail - (TRAIL_DRAIN_PER_S * elapsed) / 1000);
    }
    this.trail = Math.max(this.trail, ratio);
    this.health = ratio;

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
    return this.trail;
  }

  /** 0..1 white flash on the hull right after a hit. */
  hitFlash(now: number): number {
    const t = (now - this.hitAt) / HIT_FLASH_MS;
    return t >= 0 && t < 1 ? (1 - t) ** 2 : 0;
  }

  /** 0..1 progress of the light sweep a heavy hit sends across the pilot panel; -1 when none. */
  hitSweep(now: number): number {
    const t = (now - this.hitAt) / SWEEP_MS;
    return this.hitForce >= 0.6 && t >= 0 && t < 1 ? t : -1;
  }

  /** 0..1 rim alert as strong as the blow, lingering a little longer than the flash. */
  hitAlert(now: number): number {
    const t = (now - this.hitAt) / (HIT_FLASH_MS * 2.5);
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
    this.health = Number.NaN;
    this.trail = 0;
    this.hitAt = Number.NEGATIVE_INFINITY;
    this.lastNow = Number.NaN;
    this.shownPoints = Number.NaN;
    this.status = 0;
    this.eventId = null;
    this.toast = null;
  }
}
