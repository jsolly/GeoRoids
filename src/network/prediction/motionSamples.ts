/** Snapshots kept per body: 270 ms at 30 Hz, enough to straddle the interpolation delay. */
const CAPACITY = 8;
/** A stalled ship coasts on its last velocity at most this long (200 ms), then holds. */
export const MAX_EXTRAPOLATION_TICKS = 12;
/**
 * A stalled rock coasts longer, half a second: it drifts on its own momentum,
 * so carrying it on is right far more often than for a steered ship, and a
 * lost TCP segment stalls every snapshot behind it for about 200-300 ms.
 */
export const ROCK_EXTRAPOLATION_TICKS = 30;

/** One body's pose at a fractional tick. Velocity is px and spin rad per tick. */
export interface SampledPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
}

export function emptySampledPose(): SampledPose {
  return { x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0 };
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * The last few authoritative poses of one body, stamped with their server
 * ticks, and the pose between them at any tick. Between two samples the path
 * is a cubic Hermite through both positions with both velocities, so a curve
 * stays a curve; past the newest it coasts on the last velocity for at most
 * `coastTicks`, then holds.
 */
export class MotionSamples {
  constructor(private readonly coastTicks: number) {}

  private readonly ticks = new Float64Array(CAPACITY);
  private readonly xs = new Float64Array(CAPACITY);
  private readonly ys = new Float64Array(CAPACITY);
  private readonly vxs = new Float64Array(CAPACITY);
  private readonly vys = new Float64Array(CAPACITY);
  private readonly angles = new Float64Array(CAPACITY);
  private readonly spins = new Float64Array(CAPACITY);
  /** Oldest first: index `i` lives at `(start + i) % CAPACITY`. */
  private start = 0;
  private count = 0;

  get size(): number {
    return this.count;
  }

  /** The tick of the newest sample, or undefined when empty. */
  newestTick(): number | undefined {
    return this.count === 0 ? undefined : this.ticks[this.slot(this.count - 1)];
  }

  clear(): void {
    this.start = 0;
    this.count = 0;
  }

  /**
   * Add the pose a snapshot stamped `tick` reported. A tick no newer than the
   * newest replaces nothing and is ignored: snapshots only move forward.
   */
  push(tick: number, pose: SampledPose): boolean {
    const newest = this.newestTick();
    if (newest !== undefined && tick <= newest) {
      return false;
    }
    if (this.count === CAPACITY) {
      this.start = (this.start + 1) % CAPACITY;
      this.count -= 1;
    }
    const slot = this.slot(this.count);
    this.ticks[slot] = tick;
    this.xs[slot] = pose.x;
    this.ys[slot] = pose.y;
    this.vxs[slot] = pose.vx;
    this.vys[slot] = pose.vy;
    this.angles[slot] = pose.angle;
    this.spins[slot] = pose.spin;
    this.count += 1;
    return true;
  }

  /** Write the newest sample into `out`. False when empty. */
  newest(out: SampledPose): boolean {
    if (this.count === 0) {
      return false;
    }
    this.copy(this.slot(this.count - 1), out);
    return true;
  }

  /** Write the pose at fractional `tick` into `out`. False when empty. */
  evaluate(tick: number, out: SampledPose): boolean {
    if (this.count === 0) {
      return false;
    }
    const first = this.slot(0);
    if (tick <= (this.ticks[first] ?? 0)) {
      this.copy(first, out);
      return true;
    }
    const last = this.slot(this.count - 1);
    const lastTick = this.ticks[last] ?? 0;
    if (tick >= lastTick) {
      this.copy(last, out);
      const ahead = Math.min(this.coastTicks, tick - lastTick);
      out.x += out.vx * ahead;
      out.y += out.vy * ahead;
      out.angle = wrapAngle(out.angle + out.spin * ahead);
      return true;
    }
    for (let index = this.count - 2; index >= 0; index--) {
      const a = this.slot(index);
      const fromTick = this.ticks[a] ?? 0;
      if (fromTick > tick) {
        continue;
      }
      const b = this.slot(index + 1);
      const span = (this.ticks[b] ?? 0) - fromTick;
      const u = (tick - fromTick) / span;
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      const x0 = this.xs[a] ?? 0;
      const y0 = this.ys[a] ?? 0;
      const x1 = this.xs[b] ?? 0;
      const y1 = this.ys[b] ?? 0;
      const vx0 = this.vxs[a] ?? 0;
      const vy0 = this.vys[a] ?? 0;
      const vx1 = this.vxs[b] ?? 0;
      const vy1 = this.vys[b] ?? 0;
      out.x = h00 * x0 + h10 * span * vx0 + h01 * x1 + h11 * span * vx1;
      out.y = h00 * y0 + h10 * span * vy0 + h01 * y1 + h11 * span * vy1;
      out.vx = vx0 + (vx1 - vx0) * u;
      out.vy = vy0 + (vy1 - vy0) * u;
      const angle0 = this.angles[a] ?? 0;
      out.angle = wrapAngle(angle0 + wrapAngle((this.angles[b] ?? 0) - angle0) * u);
      out.spin = (this.spins[a] ?? 0) + ((this.spins[b] ?? 0) - (this.spins[a] ?? 0)) * u;
      return true;
    }
    this.copy(first, out);
    return true;
  }

  private slot(index: number): number {
    return (this.start + index) % CAPACITY;
  }

  private copy(slot: number, out: SampledPose): void {
    out.x = this.xs[slot] ?? 0;
    out.y = this.ys[slot] ?? 0;
    out.vx = this.vxs[slot] ?? 0;
    out.vy = this.vys[slot] ?? 0;
    out.angle = this.angles[slot] ?? 0;
    out.spin = this.spins[slot] ?? 0;
  }
}
