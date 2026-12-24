/**
 * The current round a ride: while a hull runs along the contours, streaks of light run on the
 * lines beside it, combed along their curves, so the whole flank of the slope reads as flowing.
 * They keep to the ground: a hull's streaks light where it passes and die behind it, farther
 * back the faster it goes. The farther a line lies from the hull, the fainter its streak.
 */

import { sampleSurface } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position, Velocity } from '../../../shared-types';
import { LockedRail, type RailPoint } from './lockedRail';
import { pushRibbonCurve, type RibbonKnot, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

const STREAK = {
  /** The lines that carry one, in levels from the hull's own: hairlines lie at the halves. */
  lines: [-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2],
  /** Lines nearer than `least` or farther than `most` (world units) from the hull carry none. */
  least: 16,
  most: 260,
  /** How long a streak lives behind the hull (seconds) and how far it leads it (world units). */
  seconds: 0.55,
  lead: 46,
  step: 13,
  /** Peak brightness, half width (world units), and how far off its line, toward the hull, it runs. */
  alpha: 0.62,
  halfWidth: 1.9,
  inset: 5,
  /** A line must run this nearly along the flight (cosine) to carry one, and carries it fully at `fully`. */
  along: 0.7,
  fully: 0.95,
} as const;

const knots = [
  { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 },
  { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 },
] as [RibbonKnot, RibbonKnot];

export class RailStreaks {
  private readonly rail = new LockedRail();
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private readonly surface = { height: 0, slopeX: 0, slopeY: 0 };

  /** Add the streaks round a hull at `velocity` (world units per second), `strength` 0..1 of a full ride. */
  emit(
    frame: SceneFrame,
    { x, y }: Position,
    velocity: Velocity,
    strength: number,
    color: Readonly<Rgb>
  ): void {
    const speed = Math.hypot(velocity.x, velocity.y);
    if (strength < 0.05 || speed < 1 || !frame.isVisible(x, y, STREAK.most)) {
      return;
    }
    const { height } = sampleSurface(getTerrainField(), x, y, this.surface);
    const own = Math.round((height / TERRAIN.CONTOUR_INTERVAL) * 2) / 2;
    const length = speed * STREAK.seconds;
    for (const offset of STREAK.lines) {
      const level = own + offset;
      if (!this.rail.locate(frame.contours, level, x, y)) {
        continue;
      }
      const { tangent } = this.rail;
      const away = Math.hypot(tangent.x - x, tangent.y - y);
      const heading = (velocity.x * tangent.tx + velocity.y * tangent.ty) / speed;
      const combed = (Math.abs(heading) - STREAK.along) / (STREAK.fully - STREAK.along);
      if (away < STREAK.least || away > STREAK.most || combed <= 0) {
        continue;
      }
      const near = 1 - away / STREAK.most;
      const peak = STREAK.alpha * strength * Math.min(1, combed) * near ** 0.7;
      this.streak(frame, x, y, level, heading < 0 ? -1 : 1, length, peak, color);
    }
  }

  private streak(
    frame: SceneFrame,
    x: number,
    y: number,
    level: number,
    way: number,
    length: number,
    peak: number,
    color: Readonly<Rgb>
  ): void {
    const { point } = this;
    const { tangent } = this.rail;
    // The hull's side of the line, which stays the same all along it.
    const side = (x - tangent.x) * -tangent.ty + (y - tangent.y) * tangent.tx < 0 ? -1 : 1;
    // Two runs from beside the hull, one ahead and one behind, each from its bright end out.
    for (const run of [STREAK.lead, length]) {
      const out = run === STREAK.lead ? way : -way;
      let [from, to] = knots;
      const count = Math.ceil(run / STREAK.step);
      for (let n = 0; n <= count; n++) {
        const s = (run * n) / count;
        if (!this.rail.pointAt(out * s, point)) {
          break;
        }
        to.x = point.x - point.ty * side * STREAK.inset;
        to.y = point.y + point.tx * side * STREAK.inset;
        // Normals keep one sense whichever way the run is walked, as a ribbon's must.
        to.nx = -point.ty * out;
        to.ny = point.tx * out;
        // The brightness is woven into the ground, so it streams past as the hull flies on.
        const woven =
          0.58 + 0.42 * Math.sin(point.x * 0.061 + level * 2.3) * Math.cos(point.y * 0.067);
        const left = Math.max(0, 1 - s / run);
        to.halfWidth = STREAK.halfWidth * (0.35 + 0.65 * left);
        to.heat = 0;
        to.r = color[0];
        to.g = color[1];
        to.b = color[2];
        to.alpha = peak * woven * left ** 1.2;
        if (n > 0 && (from.alpha > 0.004 || to.alpha > 0.004)) {
          pushRibbonCurve(frame, from, to);
        }
        [from, to] = [to, from];
      }
    }
  }
}
