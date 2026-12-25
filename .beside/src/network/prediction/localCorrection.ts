/** A correction further than this is a teleport and is shown at once. */
const CORRECTION_BLEND_LIMIT_PX = 240;
/** Per-frame retention of the drawn offset: a 150 ms time constant. */
const RETENTION = Math.exp(-1 / 9);
const DONE_PX = 0.05;

/**
 * The render-only offset that hides a server correction of the local hull.
 * When authority moves the simulated hull, the drawn hull stays where it was
 * and this offset (drawn minus simulated) fades over about 150 ms. Only the
 * position is eased: the heading the pilot steers is never smoothed, and the
 * simulation, collisions and every pose sent use the true position.
 */
export class LocalCorrection {
  private offsetX = 0;
  private offsetY = 0;

  /**
   * The simulated hull moved from `from` to `to`. Returns whether the move is
   * eased (`blend`) or, past `CORRECTION_BLEND_LIMIT_PX`, shown at once (`snap`).
   */
  absorb(from: { x: number; y: number }, to: { x: number; y: number }): 'blend' | 'snap' {
    const x = this.offsetX + from.x - to.x;
    const y = this.offsetY + from.y - to.y;
    if (Math.hypot(x, y) > CORRECTION_BLEND_LIMIT_PX) {
      this.clear();
      return 'snap';
    }
    this.offsetX = x;
    this.offsetY = y;
    return 'blend';
  }

  clear(): void {
    this.offsetX = 0;
    this.offsetY = 0;
  }

  /** One simulation frame passed. */
  decay(): void {
    this.offsetX *= RETENTION;
    this.offsetY *= RETENTION;
    if (Math.abs(this.offsetX) + Math.abs(this.offsetY) < DONE_PX) {
      this.offsetX = 0;
      this.offsetY = 0;
    }
  }

  /** Where to draw a hull simulated at `position`. */
  drawnInto(position: { x: number; y: number }, out: { x: number; y: number }): void {
    out.x = position.x + this.offsetX;
    out.y = position.y + this.offsetY;
  }
}
