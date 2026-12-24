import type { HudRect } from './hudStyle';

/** When each part starts to come in after the landing, in milliseconds: one read at a time. */
export const HUD_ARRIVAL = { pilot: 250, radar: 500, roster: 800, objective: 1050, field: 1500 };
const SLIDE_MS = 420;

/**
 * The HUD's entrance after the title's launch: the landing is the pilot's alone for a beat, then
 * the panels slide in from the screen's edges one after another, and the marks over the field
 * come last. Play entered any other way has its HUD at once.
 */
export class HudArrival {
  private waiting = false;
  private at: number | null = null;

  /** The launch is still flying the pilot in. */
  hold(): void {
    this.waiting = true;
  }

  observe(now: number): void {
    if (this.waiting) {
      this.waiting = false;
      this.at = now;
    } else if (this.at !== null && now - this.at > HUD_ARRIVAL.field + SLIDE_MS) {
      this.at = null;
    }
  }

  reset(): void {
    this.waiting = false;
    this.at = null;
  }

  /** Whether the part that starts at `start` has begun to come in. */
  has(start: number, now: number): boolean {
    return this.at === null || now - this.at >= start;
  }

  /** Paint one panel where its entrance has brought it, from the side of the screen it sits by. */
  slide(
    ctx: CanvasRenderingContext2D,
    rect: HudRect,
    width: number,
    start: number,
    now: number,
    paint: () => void
  ): void {
    if (!this.has(start, now)) {
      return;
    }
    const share = this.at === null ? 1 : Math.min(1, (now - this.at - start) / SLIDE_MS);
    if (share >= 1) {
      paint();
      return;
    }
    const left = rect.x + rect.width / 2 < width / 2;
    const away = left ? -(rect.x + rect.width + 16) : width - rect.x + 16;
    ctx.save();
    ctx.translate(away * (1 - share) ** 3, 0);
    try {
      paint();
    } finally {
      ctx.restore();
    }
  }
}
