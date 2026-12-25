import { WORLD } from '../../../shared/world';

/** The ranges the dial prints, in world units. The widest is what it shows while you fly alone. */
const STEPS = [500, 600, 750, WORLD.minimapRadius] as const;
const WIDEST = STEPS.length - 1;
/** The dial closes in once the whole crew has kept inside this share of a tighter range… */
const TIGHTEN_WITHIN = 0.8;
const TIGHTEN_AFTER_MS = 1500;
/** …and opens once one of them has been past this share of it. The gap between keeps it from hunting. */
const WIDEN_PAST = 0.96;
const WIDEN_AFTER_MS = 500;
/** How long the dial takes to turn from one range to the next. */
const TURN_MS = 1800;
/** The dial may be this much tighter than the screen is wide: what is left over sits at its rim. */
const SCREEN_SLACK = 1.07;

/**
 * How far the radar looks. While the crew flies together it closes in, so partners a hull or two
 * apart stand clear of each other; when one leaves it opens again. It never looks less far than the
 * screen does, turns slowly, and a crew flying along a limit never makes it hunt.
 */
export class RadarRange {
  private step = WIDEST;
  private from: number = WORLD.minimapRadius;
  private turnedAt = Number.NEGATIVE_INFINITY;
  /** When the crew first asked for the range it asks for now. */
  private wanted = WIDEST;
  private wantedAt = Number.NEGATIVE_INFINITY;

  /**
   * `farthest` is the distance of the partner farthest off, or null without one; `screenReach` how
   * far the screen shows from the ship along its longer side.
   */
  observe(farthest: number | null, screenReach: number, now: number): void {
    const want = farthest === null ? WIDEST : this.wantedStep(farthest, screenReach);
    if (want !== this.wanted) {
      this.wanted = want;
      this.wantedAt = now;
    }
    const patience = want < this.step ? TIGHTEN_AFTER_MS : WIDEN_AFTER_MS;
    if (want !== this.step && this.turn(now) >= 1 && now - this.wantedAt >= patience) {
      this.from = this.radius(now);
      this.step = want;
      this.turnedAt = now;
    }
  }

  private wantedStep(farthest: number, screenReach: number): number {
    const fits = STEPS.findIndex(
      (range, step) =>
        screenReach <= range * SCREEN_SLACK &&
        farthest <= range * (step < this.step ? TIGHTEN_WITHIN : WIDEN_PAST)
    );
    return fits < 0 ? WIDEST : fits;
  }

  /** 0..1 through the turn to the range last chosen. */
  turn(now: number): number {
    return Math.max(0, Math.min(1, (now - this.turnedAt) / TURN_MS));
  }

  /** World units from the dial's middle to its rim, this frame. */
  radius(now: number): number {
    const t = this.turn(now);
    const eased = t * t * (3 - 2 * t);
    return this.from * (this.figure() / this.from) ** eased;
  }

  /** The range the dial prints: where it is going, so the figure changes once and never counts. */
  figure() {
    return STEPS[this.step] ?? WORLD.minimapRadius;
  }

  reset(): void {
    this.step = WIDEST;
    this.from = WORLD.minimapRadius;
    this.turnedAt = Number.NEGATIVE_INFINITY;
    this.wanted = WIDEST;
    this.wantedAt = Number.NEGATIVE_INFINITY;
  }
}
