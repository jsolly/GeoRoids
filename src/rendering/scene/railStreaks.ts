/**
 * Streamlines: while a hull runs along the contours, light streams back from it down the very
 * lines beside it, bending as each one bends, so the whole flank of the slope reads as flowing.
 * A streamline leaves abreast of the hull, is fullest a little behind it and tapers to nothing, and gleams
 * run back along it. It reaches no farther back than the ride began and never leaves its line,
 * so none of them cross. The farther a line lies from the hull, the fainter and thinner its light.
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
  lines: [-3, -2.5, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3],
  /** Lines nearer than `least` or farther than `most` (world units) from the hull carry none. */
  least: 14,
  most: 270,
  /**
   * How long a streak lives behind the hull (seconds), longer the nearer its line lies: the far
   * ones have this share of it. It is fullest this far down its length.
   */
  seconds: 0.6,
  farShare: 0.45,
  crest: 0.16,
  step: 12,
  /** Peak brightness, half width (world units), and how far off its line, toward the hull, it runs. */
  alpha: 1,
  halfWidth: 2.7,
  inset: 2.5,
  /** Gleams run back along it, one this often (seconds), this long (world units) and this much brighter. */
  gleamSeconds: 0.32,
  gleamLength: 26,
  gleam: 0.7,
  /** A line must run this nearly along the flight (cosine) to carry one, and carries it fully at `fully`. */
  along: 0.82,
  fully: 0.97,
} as const;

const knots = [
  { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 },
  { x: 0, y: 0, nx: 0, ny: 1, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 },
] as [RibbonKnot, RibbonKnot];

export class RailStreaks {
  private readonly rail = new LockedRail();
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private readonly surface = { height: 0, slopeX: 0, slopeY: 0 };

  /**
   * Add the streaks round a hull at `velocity` (world units per second), `strength` 0..1 of a full
   * ride that has lasted `ridden` seconds.
   */
  emit(
    frame: SceneFrame,
    { x, y }: Position,
    velocity: Velocity,
    strength: number,
    ridden: number,
    color: Readonly<Rgb>
  ): void {
    const speed = Math.hypot(velocity.x, velocity.y);
    if (strength < 0.05 || speed < 1 || !frame.isVisible(x, y, STREAK.most)) {
      return;
    }
    const { height } = sampleSurface(getTerrainField(), x, y, this.surface);
    const own = Math.round((height / TERRAIN.CONTOUR_INTERVAL) * 2) / 2;
    const length = speed * Math.min(ridden, STREAK.seconds);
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
      const reach = length * (STREAK.farShare + (1 - STREAK.farShare) * near);
      this.streak(frame, x, y, level, heading < 0 ? -1 : 1, reach, peak, near, color);
    }
  }

  /** One streamline: from abreast of the hull back along its line, `way` being the way of flight. */
  private streak(
    frame: SceneFrame,
    x: number,
    y: number,
    level: number,
    way: number,
    length: number,
    peak: number,
    near: number,
    color: Readonly<Rgb>
  ): void {
    const { point } = this;
    const { tangent } = this.rail;
    const count = Math.ceil(length / STREAK.step);
    if (count < 2) {
      return;
    }
    // The hull's side of the line, which stays the same all along it.
    const side = (x - tangent.x) * -tangent.ty + (y - tangent.y) * tangent.tx < 0 ? -1 : 1;
    // Each line's gleams keep their own beat, so they never march in step.
    const spacing = (length / STREAK.seconds) * STREAK.gleamSeconds;
    const beat = frame.time / STREAK.gleamSeconds + level * 0.37;
    const run = (beat - Math.floor(beat)) * spacing;
    let [from, to] = knots;
    for (let n = 0; n <= count; n++) {
      const t = n / count;
      const s = length * t;
      if (!this.rail.pointAt(-way * s, point)) {
        break;
      }
      to.x = point.x - point.ty * side * STREAK.inset;
      to.y = point.y + point.tx * side * STREAK.inset;
      // Normals keep one sense all along the walk, as a ribbon's must.
      to.nx = point.ty * way;
      to.ny = -point.tx * way;
      const swell =
        t < STREAK.crest ? t / STREAK.crest : 1 - (t - STREAK.crest) / (1 - STREAK.crest);
      const full = swell * swell * (3 - 2 * swell);
      const off = s - run - Math.round((s - run) / spacing) * spacing;
      const gleam = 1 + STREAK.gleam * Math.exp(-((off / STREAK.gleamLength) ** 2));
      to.halfWidth = STREAK.halfWidth * (0.55 + 0.45 * near) * (0.2 + 0.8 * full);
      to.heat = 0;
      to.r = color[0];
      to.g = color[1];
      to.b = color[2];
      to.alpha = peak * full * gleam;
      if (n > 0 && (from.alpha > 0.004 || to.alpha > 0.004)) {
        pushRibbonCurve(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }
}
