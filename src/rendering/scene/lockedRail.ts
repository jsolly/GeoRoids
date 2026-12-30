/**
 * The rail a lock lights: the connected contour line passing nearest the ship, and any point
 * along it by distance from the ship. The lock's light, its pulse and the sparks off a tight
 * bend all run along this line, never across the floor.
 */

import type { ContourLayer } from './sceneFrame';

type Segment = ContourLayer['segments'][number];

export interface RailPoint {
  x: number;
  y: number;
  /** Unit tangent, the way distances along the rail grow. */
  tx: number;
  ty: number;
}

export class LockedRail {
  /** The rail's index in its level, or -1 when no line of the level is in view. */
  rail = -1;
  /** Distance along the rail nearest the ship, and once round it (0 when it is open). */
  along = 0;
  loop = 0;
  /** An open rail's whole length (0 when it is closed). */
  length = 0;
  /** The rail's direction at that point. */
  readonly tangent: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
  /** The rail's own drawn segments, in the level's order, and which of them is nearest the ship. */
  private readonly segments: Segment[] = [];
  private nearest = 0;
  /** Where the last search ended, back along the rail and forward: distance reached, segments out. */
  private readonly reachedBack = { distance: 0, step: 0 };
  private readonly reachedAhead = { distance: 0, step: 0 };

  /** Find the line of `level` nearest (`x`, `y`) among the drawn contours. */
  locate(contours: readonly ContourLayer[], level: number, x: number, y: number): boolean {
    this.rail = -1;
    for (const end of [this.reachedBack, this.reachedAhead]) {
      end.distance = 0;
      end.step = 0;
    }
    const layer = contours.find((candidate) => candidate.index === level);
    if (layer === undefined) {
      return false;
    }
    let closest = 0;
    let nearest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < layer.segments.length; i++) {
      const segment = layer.segments[i] as Segment;
      const dx = segment.bx - segment.ax;
      const dy = segment.by - segment.ay;
      const square = dx * dx + dy * dy;
      const reach = square > 0 ? ((x - segment.ax) * dx + (y - segment.ay) * dy) / square : 0;
      const t = Math.min(1, Math.max(0, reach));
      const distance = (x - segment.ax - t * dx) ** 2 + (y - segment.ay - t * dy) ** 2;
      if (distance < nearest) {
        nearest = distance;
        closest = i;
        this.rail = segment.rail;
        this.along = segment.along + t * Math.sqrt(square);
      }
    }
    if (this.rail < 0) {
      return false;
    }
    this.segments.length = 0;
    for (let i = 0; i < layer.segments.length; i++) {
      const segment = layer.segments[i] as Segment;
      if (segment.rail === this.rail) {
        if (i === closest) {
          this.nearest = this.segments.length;
        }
        this.segments.push(segment);
      }
    }
    const line = layer.rails[this.rail];
    this.loop = line?.closed ? line.length : 0;
    this.length = line && !line.closed ? line.length : 0;
    return this.pointAt(0, this.tangent);
  }

  /**
   * How far a light that would reach `most` (world units) from the ship runs along this line: at
   * most half way round a closed one, so on a small knoll's ring it never lies over itself.
   */
  span(most: number): number {
    return this.loop > 0 ? Math.min(most, this.loop / 2) : most;
  }

  /**
   * The point `distance` along the rail from the ship (negative: back along it), written to
   * `out`; false when the drawn part of the rail does not reach that far. A search farther out
   * than the last goes on from there, so ask for a run of points from the ship outward.
   */
  pointAt(distance: number, out: RailPoint): boolean {
    let target = this.along + distance;
    if (this.loop > 0) {
      target -= Math.floor(target / this.loop) * this.loop;
    }
    const way = distance < 0 ? -1 : 1;
    const end = distance < 0 ? this.reachedBack : this.reachedAhead;
    const onward = Math.abs(distance) >= end.distance ? end.step : 0;
    const found =
      this.search(target, way, onward, this.segments.length, out) ??
      // Once round a loop the search comes back to where it began.
      (this.loop > 0 ? this.search(target, way, 0, onward, out) : null);
    if (found === null) {
      return false;
    }
    end.distance = Math.abs(distance);
    end.step = found;
    return true;
  }

  /** The segment holding `target` between `from` and `to` segments out, its point written to `out`. */
  private search(
    target: number,
    way: number,
    from: number,
    to: number,
    out: RailPoint
  ): number | null {
    const count = this.segments.length;
    for (let step = from; step < to; step++) {
      const segment = this.segments[(this.nearest + way * step + count) % count] as Segment;
      const at = target - segment.along;
      const dx = segment.bx - segment.ax;
      const dy = segment.by - segment.ay;
      // No segment is longer than its two sides together, which rules most out without a root.
      if (at < -1e-3 || at > Math.abs(dx) + Math.abs(dy) + 2e-3) {
        continue;
      }
      const length = Math.hypot(dx, dy);
      if (length < 1e-6 || at > length + 1e-3) {
        continue;
      }
      out.tx = dx / length;
      out.ty = dy / length;
      out.x = segment.ax + out.tx * at;
      out.y = segment.ay + out.ty * at;
      return step;
    }
    return null;
  }
}
