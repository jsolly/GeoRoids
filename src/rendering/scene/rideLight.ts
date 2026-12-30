/**
 * The light a ride throws off its rail, drawn as ribbons so both backends show the same: the comets
 * racing up it, the core that burns white round a tight bend, and the ring that opens when a hull lets the rail go.
 * What the ride does to the ground itself is `RideSurge` (`floorSurge.ts`).
 */

import { CONTOUR_LOCK_LOOK } from './floorLook';
import type { LockedRail, RailPoint } from './lockedRail';
import { pushRibbonCurve, type RibbonKnot, ribbonKnot, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

/** Distances are world units along the rail; `from` and `full` are turn radii. */
const BEND = {
  ahead: 616,
  behind: 280,
  step: 14,
  /** The bend at a point is measured this many steps either side of it. */
  span: 2,
  from: 300,
  full: 85,
  /** Half width of the hot core on a gentle bend, and what the tightest adds. */
  halfWidth: 0.8,
  swell: 2.2,
  heat: 1,
  alpha: 0.9,
} as const;

const BEND_POINTS = Math.max(BEND.ahead, BEND.behind) / BEND.step + 1;
const bendX = new Float64Array(BEND_POINTS);
const bendY = new Float64Array(BEND_POINTS);
const bendTx = new Float64Array(BEND_POINTS);
const bendTy = new Float64Array(BEND_POINTS);
const point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };
const knots: [RibbonKnot, RibbonKnot] = [ribbonKnot(1), ribbonKnot(1)];

/** 0..1: how tight a turn of `angle` (radians) over `length` world units is. */
function tightness(angle: number, length: number): number {
  const curve = Math.abs(angle) / length;
  const t = (curve - 1 / BEND.from) / (1 / BEND.full - 1 / BEND.from);
  const held = Math.min(1, Math.max(0, t));
  return held * held * (3 - 2 * held);
}

/** Burns the bends of a rail ridden `way` round it white, `strength` (0..1) strong. */
export function emitBendHeat(
  frame: SceneFrame,
  rail: LockedRail,
  way: number,
  strength: number,
  color: Readonly<Rgb>
): void {
  if (strength < 0.02) {
    return;
  }
  for (const [side, most] of [
    [way, BEND.ahead],
    [-way, BEND.behind],
  ] as const) {
    const reach = rail.span(most);
    let count = 0;
    while (count * BEND.step <= reach && rail.pointAt(side * count * BEND.step, point)) {
      bendX[count] = point.x;
      bendY[count] = point.y;
      bendTx[count] = point.tx;
      bendTy[count] = point.ty;
      count += 1;
    }
    let [from, to] = knots;
    for (let n = 0; n < count; n++) {
      const a = Math.max(0, n - BEND.span);
      const b = Math.min(count - 1, n + BEND.span);
      const ax = bendTx[a] as number;
      const ay = bendTy[a] as number;
      const bx = bendTx[b] as number;
      const by = bendTy[b] as number;
      const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      const tight = b > a ? tightness(turn, (b - a) * BEND.step) : 0;
      const left = 1 - (n * BEND.step) / reach;
      to.x = bendX[n] as number;
      to.y = bendY[n] as number;
      to.nx = -(bendTy[n] as number);
      to.ny = bendTx[n] as number;
      to.halfWidth = BEND.halfWidth + BEND.swell * tight;
      to.heat = BEND.heat * tight;
      to.alpha = BEND.alpha * tight * strength * Math.min(1, left * 2.5);
      to.r = color[0];
      to.g = color[1];
      to.b = color[2];
      if (n > 0 && (from.alpha > 0.01 || to.alpha > 0.01)) {
        pushRibbonCurve(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }
}

/**
 * The white-hot needle at the head of each comet a ride sends up its rail (`CONTOUR_LOCK_LOOK.flow`,
 * whose swell of the line runs under it): how long it is, how far behind the swell's own front its
 * point runs, its half width, how far ahead and behind the hull it shows, and how far off it has
 * cooled from white. World units.
 */
const NEEDLE = {
  length: 150,
  point: 26,
  pieces: 7,
  step: 24,
  halfWidth: 5.4,
  ahead: 1100,
  cools: 620,
  behind: 420,
} as const;

/**
 * One needle of light lying on `rail`, its point `head` along it from where the rail was located and
 * the rest `length` behind that, following its curves. `way` is the way it points, and `heat` (0..1)
 * how white it burns.
 */
export function emitNeedle(
  frame: SceneFrame,
  rail: LockedRail,
  way: number,
  head: number,
  length: number,
  halfWidth: number,
  alpha: number,
  heat: number,
  color: Readonly<Rgb>
): void {
  const pieces = Math.max(NEEDLE.pieces, Math.ceil(length / NEEDLE.step));
  let [from, to] = knots;
  for (let n = 0; n <= pieces; n++) {
    const t = n / pieces;
    if (!rail.pointAt((head - length * (1 - t)) * way, point)) {
      break;
    }
    // Drawn out behind, fullest near the head and pointed at it.
    const full = t < 0.8 ? (t / 0.8) ** 1.5 : Math.sqrt(1 - (t - 0.8) / 0.2);
    to.x = point.x;
    to.y = point.y;
    to.nx = -point.ty * way;
    to.ny = point.tx * way;
    to.halfWidth = halfWidth * (0.2 + 0.8 * full);
    to.heat = full * heat;
    to.alpha = alpha * full;
    to.r = color[0];
    to.g = color[1];
    to.b = color[2];
    if (n > 0) {
      pushRibbonCurve(frame, from, to);
    }
    [from, to] = [to, from];
  }
}

/** Draws the needles of comets that have run `at` world units past the hull, `strength` strong. */
export function emitComets(
  frame: SceneFrame,
  rail: LockedRail,
  way: number,
  at: number,
  strength: number,
  color: Readonly<Rgb>
): void {
  const { spacing, hull, clear } = CONTOUR_LOCK_LOOK.flow;
  const ahead = rail.span(NEEDLE.ahead);
  const behind = rail.span(NEEDLE.behind);
  const first = at - NEEDLE.point - Math.ceil(behind / spacing) * spacing;
  for (let head = first; head < ahead; head += spacing) {
    const reach = head > 0 ? ahead : behind;
    const off = Math.abs(head - NEEDLE.length / 2);
    const near = hull + (1 - hull) * Math.min(1, off / clear);
    const shown = strength * near * Math.max(0, 1 - (off / reach) ** 2);
    if (shown < 0.03) {
      continue;
    }
    // White-hot near the hull and cooling to the rail's teal far off, where white would grey at the screen's edge.
    const heat = Math.max(0, 1 - off / NEEDLE.cools);
    const wide = NEEDLE.halfWidth * (0.6 + 0.4 * shown);
    emitNeedle(frame, rail, way, head, NEEDLE.length, wide, shown, heat, color);
  }
}

/** The ring that opens round a hull as it lets its rail go: how finely it is cut, and how white it burns. */
const RING = { pieces: 48, heat: 0.7 } as const;

/** A ring of light lying on the ground round (`x`, `y`). */
export function emitLightRing(
  frame: SceneFrame,
  x: number,
  y: number,
  radius: number,
  halfWidth: number,
  alpha: number,
  color: Readonly<Rgb>
): void {
  let [from, to] = knots;
  for (let n = 0; n <= RING.pieces; n++) {
    const angle = (n / RING.pieces) * Math.PI * 2;
    to.nx = Math.cos(angle);
    to.ny = Math.sin(angle);
    to.x = x + to.nx * radius;
    to.y = y + to.ny * radius;
    to.halfWidth = halfWidth;
    to.heat = RING.heat * alpha;
    to.alpha = alpha;
    to.r = color[0];
    to.g = color[1];
    to.b = color[2];
    if (n > 0) {
      pushRibbonCurve(frame, from, to);
    }
    [from, to] = [to, from];
  }
}
