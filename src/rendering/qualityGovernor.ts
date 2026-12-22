/**
 * Render-scale governor for the world canvas. It starts at the device's capped
 * pixel ratio and steps down one level (… → 1.5 → 1.25 → 1.0) when a window of
 * frames runs long, and back up only after a sustained run of fast windows. It
 * scales only the offscreen scene target: the world canvas backbuffer stays at
 * the capped ratio, so a step never reallocates it, and the HUD canvas never
 * changes resolution with it, so text stays crisp. A diagnostic `renderDpr` holds it
 * at that ratio, so a comparison or a capture never changes resolution midway.
 */

const GOVERNOR_TUNING = {
  /** Highest backing ratio any device renders the world at. */
  dprCap: 2,
  steps: [1.5, 1.25, 1] as const,
  windowFrames: 45,
  /** Step down when a window's mean frame interval exceeds this. */
  slowMs: 21,
  /** Step up only after this many consecutive windows under `fastMs`. */
  fastMs: 15,
  fastWindows: 6,
} as const;

export class QualityGovernor {
  private levels: number[] = [1];
  private level = 0;
  private windowTotal = 0;
  private windowCount = 0;
  private fastStreak = 0;

  /** Reset for a device pixel ratio, or hold at it when `fixed`. */
  configure(devicePixelRatio: number, fixed: boolean): void {
    const top = Math.max(1, Math.min(devicePixelRatio, GOVERNOR_TUNING.dprCap));
    const levels = [top];
    if (!fixed) {
      for (const step of GOVERNOR_TUNING.steps) {
        if (step < top - 1e-6) {
          levels.push(step);
        }
      }
    }
    this.levels = levels;
    this.level = 0;
    this.windowTotal = 0;
    this.windowCount = 0;
    this.fastStreak = 0;
  }

  /** The capped device pixel ratio: the backbuffer ratio every step renders into. */
  top(): number {
    return this.levels[0] ?? 1;
  }

  scale(): number {
    return this.levels[this.level] ?? 1;
  }

  /** Feed one frame interval; returns true when the render scale changed. */
  observe(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) {
      return false;
    }
    this.windowTotal += frameMs;
    this.windowCount += 1;
    if (this.windowCount < GOVERNOR_TUNING.windowFrames) {
      return false;
    }
    const mean = this.windowTotal / this.windowCount;
    this.windowTotal = 0;
    this.windowCount = 0;
    if (mean > GOVERNOR_TUNING.slowMs && this.level < this.levels.length - 1) {
      this.level += 1;
      this.fastStreak = 0;
      return true;
    }
    if (mean < GOVERNOR_TUNING.fastMs) {
      this.fastStreak += 1;
      if (this.fastStreak >= GOVERNOR_TUNING.fastWindows && this.level > 0) {
        this.level -= 1;
        this.fastStreak = 0;
        return true;
      }
    } else {
      this.fastStreak = 0;
    }
    return false;
  }
}
