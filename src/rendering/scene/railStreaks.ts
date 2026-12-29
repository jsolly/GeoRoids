/**
 * Streamlines: while a hull runs along the contours, light streams back from it down the very
 * lines beside it, bending as each one bends, so the whole flank of the slope reads as flowing.
 * A streamline leaves abreast of the hull, is fullest a little behind it and tapers to nothing, and gleams
 * run back along it. It reaches no farther back than the ride began and never leaves its line,
 * so none of them cross. The farther a line lies from the hull, the fainter and thinner its light,
 * and the later in the ride it lights, so the flow opens outward from the hull.
 */

import { sampleSurface } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position, Velocity } from '../../../shared-types';
import { CRUISE } from './floorSurge';
import { LockedRail, type RailPoint } from './lockedRail';
import { pushRibbonCurve, type RibbonKnot, ribbonKnot, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';
import { streamlineColor } from './streamlines';
import { underTownSquare } from './townFootprint';

const STREAK = {
  /** The lines that carry one, in levels from the hull's own: hairlines lie at the halves. */
  lines: [-3, -2.5, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3],
  /** Lines nearer than `least` or farther than `most` (world units) from the hull carry none. */
  least: 14,
  most: 270,
  /**
   * Speed shows in clear steps: none drifting, then under way, at cruise and on the current. Each is a streak
   * longer (world units behind the hull), on lines farther out (world units) and brighter
   * than the last; `from` is the share of full cruise a step begins at and has fully come in at.
   */
  steps: [
    { from: [0.3, 0.55], length: 90, most: 70, alpha: 0.3 },
    { from: [0.72, 0.98], length: 270, most: 170, alpha: 0.75 },
    { from: null, length: 640, most: 290, alpha: 1.1 },
  ],
  /** The far lines' streaks have this share of the near ones' length; each is fullest this far down it. */
  farShare: 0.6,
  crest: 0.3,
  step: 14,
  /**
   * How fast the flow opens outward over the lines (world units per second), and how long a line
   * takes to light once it has reached it, so none shows first as a loose tick.
   */
  openSpeed: 240,
  lightSeconds: 0.85,
  /** And how fast it runs back down each line from the hull until it is as long as it gets. */
  runSpeed: 420,
  /** How far it has cooled from ice white to violet abreast of the hull and at its tail. */
  coolFrom: 0.45,
  coolTo: 1,
  /** What a hairline's streak has of a contour's light: every other one stays a thread. */
  hair: 0.4,
  /** Half width (world units), and how far off its line, toward the hull, it runs. */
  halfWidth: 2.7,
  inset: 2.5,
  /** Gleams run back along it, one this often (seconds), this long (world units) and this much brighter. */
  gleamSeconds: 0.32,
  gleamLength: 26,
  gleam: 0.7,
  /** A line must run this nearly along the flight (cosine) to carry one, and carries it fully at `fully`. */
  along: 0.42,
  fully: 0.86,
} as const;

/** How long, how far out and how bright streaks run now. */
const pace = { length: 0, most: 0, alpha: 0 };

/** Set `pace` for a hull at `cruise` of its cruise speed, 0..1 of a full ride on the current. */
function setPace(cruise: number, riding: number): void {
  pace.length = 0;
  pace.most = 0;
  pace.alpha = 0;
  for (const { from, length, most, alpha } of STREAK.steps) {
    const in01 = from === null ? riding : (cruise - from[0]) / (from[1] - from[0]);
    const t = Math.min(1, Math.max(0, in01));
    const share = t * t * (3 - 2 * t);
    pace.length += (length - pace.length) * share;
    pace.most += (most - pace.most) * share;
    pace.alpha += (alpha - pace.alpha) * share;
  }
}

const knots: [RibbonKnot, RibbonKnot] = [ribbonKnot(1), ribbonKnot(1)];

export class RailStreaks {
  private readonly rail = new LockedRail();
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  private readonly surface = { height: 0, slopeX: 0, slopeY: 0 };
  private readonly fresh: Rgb = [0, 0, 0];
  private readonly cooled: Rgb = [0, 0, 0];

  /**
   * Add the streaks round a hull at `velocity` (world units per second), `riding` 0..1 of a full
   * ride that has lasted `ridden` seconds, flown by the pilot of `color`.
   */
  emit(
    frame: SceneFrame,
    { x, y }: Position,
    velocity: Velocity,
    riding: number,
    ridden: number,
    color: Readonly<Rgb>
  ): void {
    const speed = Math.hypot(velocity.x, velocity.y);
    setPace(speed / CRUISE, 0);
    const plain = pace.length;
    setPace(speed / CRUISE, riding);
    if (pace.alpha < 0.02 || speed < 1 || !frame.isVisible(x, y, STREAK.most)) {
      return;
    }
    const { height } = sampleSurface(getTerrainField(), x, y, this.surface);
    const own = Math.round((height / TERRAIN.CONTOUR_INTERVAL) * 2) / 2;
    streamlineColor(color, STREAK.coolFrom, this.fresh);
    streamlineColor(color, STREAK.coolTo, this.cooled);
    // In plain flight they wear the pilot's own color: the violet comes with the current.
    const current = Math.min(1, riding);
    for (const c of [0, 1, 2] as const) {
      this.fresh[c] = color[c] + (this.fresh[c] - color[c]) * current;
      this.cooled[c] = color[c] + (this.cooled[c] - color[c]) * current;
    }
    for (const offset of STREAK.lines) {
      const level = own + offset;
      if (!this.rail.locate(frame.contours, level, x, y)) {
        continue;
      }
      const { tangent } = this.rail;
      const away = Math.hypot(tangent.x - x, tangent.y - y);
      const heading = (velocity.x * tangent.tx + velocity.y * tangent.ty) / speed;
      // The flow opens outward as a ride goes on; what plain flight combs is there all along.
      const opened = ridden - away / STREAK.openSpeed;
      const length = Math.max(plain, Math.min(opened * STREAK.runSpeed, pace.length));
      const combed = (Math.abs(heading) - STREAK.along) / (STREAK.fully - STREAK.along);
      if (away < STREAK.least || away > pace.most || combed <= 0 || length <= 0) {
        continue;
      }
      const near = 1 - away / pace.most;
      const risen = plain > 0 ? 1 : Math.min(1, opened / STREAK.lightSeconds) ** 2;
      const heavy = Number.isInteger(level) ? 1 : STREAK.hair;
      const peak = heavy * pace.alpha * Math.min(1, combed) * near * risen;
      const reach = this.rail.span(length * (STREAK.farShare + (1 - STREAK.farShare) * near));
      this.streak(frame, x, y, level, heading < 0 ? -1 : 1, reach, peak, near, speed);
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
    speed: number
  ): void {
    const { point, fresh, cooled } = this;
    const { tangent } = this.rail;
    const count = Math.ceil(length / STREAK.step);
    if (count < 2) {
      return;
    }
    // The hull's side of the line, which stays the same all along it.
    const side = (x - tangent.x) * -tangent.ty + (y - tangent.y) * tangent.tx < 0 ? -1 : 1;
    // Each line's gleams keep their own beat, so they never march in step.
    const spacing = speed * STREAK.gleamSeconds;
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
      to.r = fresh[0] + (cooled[0] - fresh[0]) * t;
      to.g = fresh[1] + (cooled[1] - fresh[1]) * t;
      to.b = fresh[2] + (cooled[2] - fresh[2]) * t;
      // Town Square's deck stands over the lines it was built on, and hides their light with them.
      to.alpha = underTownSquare(point.x, point.y) ? 0 : peak * full * gleam;
      if (n > 0 && (from.alpha > 0.004 || to.alpha > 0.004)) {
        pushRibbonCurve(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }
}
