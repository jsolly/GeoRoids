/**
 * The light a ride throws off its rail, drawn as ribbons so both backends show the same: the comets
 * racing up it, the core that burns white round a tight bend, and the streaks a hull lets fly when it lets the rail go.
 * What the ride does to the ground itself is `RideSurge` (`floorSurge.ts`).
 */

import { CONTOUR_LOCK_LOOK } from './floorLook';
import type { LockedRail, RailPoint } from './lockedRail';
import {
  pushRibbonCurve,
  pushRibbonSegment,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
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
const knots: [RibbonKnot, RibbonKnot] = [ribbonKnot(), ribbonKnot()];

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
  for (const [side, reach] of [
    [way, BEND.ahead],
    [-way, BEND.behind],
  ] as const) {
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
  halfWidth: 5.4,
  ahead: 1100,
  cools: 620,
  behind: 420,
} as const;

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
  const first = at - NEEDLE.point - Math.ceil(NEEDLE.behind / spacing) * spacing;
  for (let head = first; head < NEEDLE.ahead; head += spacing) {
    const reach = head > 0 ? NEEDLE.ahead : NEEDLE.behind;
    const off = Math.abs(head - NEEDLE.length / 2);
    const near = hull + (1 - hull) * Math.min(1, off / clear);
    const shown = strength * near * Math.max(0, 1 - (off / reach) ** 2);
    if (shown < 0.03) {
      continue;
    }
    // White-hot near the hull and cooling to the rail's teal far off, where white would grey at the screen's edge.
    const heat = Math.max(0, 1 - off / NEEDLE.cools);
    let [from, to] = knots;
    for (let n = 0; n <= NEEDLE.pieces; n++) {
      const t = n / NEEDLE.pieces;
      if (!rail.pointAt((head - NEEDLE.length * (1 - t)) * way, point)) {
        break;
      }
      // Drawn out behind, fullest near the head and pointed at it.
      const full = t < 0.8 ? (t / 0.8) ** 1.5 : Math.sqrt(1 - (t - 0.8) / 0.2);
      to.x = point.x;
      to.y = point.y;
      to.nx = -point.ty * way;
      to.ny = point.tx * way;
      to.halfWidth = NEEDLE.halfWidth * (0.2 + 0.8 * full) * (0.6 + 0.4 * shown);
      to.heat = full * heat;
      to.alpha = shown * full;
      to.r = color[0];
      to.g = color[1];
      to.b = color[2];
      if (n > 0) {
        pushRibbonCurve(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }
}

/** The streaks a hull lets fly the way it leaves its rail; lengths are world units. */
const FLING = {
  seconds: 0.62,
  streaks: 13,
  /** How far to either side of the exit they fan (radians), and how far off the hull's middle they start. */
  fan: 0.3,
  abreast: 34,
  /** How far the middle ones fly after the longest ride; the outer ones fly this share of it. */
  reach: 520,
  outer: 0.45,
  halfWidth: 5,
  alpha: 1,
  pieces: 6,
} as const;

/** One hull's leaving of a rail: where, which way (unit), when and how hard (0..1). */
export interface Fling {
  x: number;
  y: number;
  ux: number;
  uy: number;
  at: number;
  power: number;
}

/** A fixed spread of numbers in 0..1, one for each streak and use, so a burst is never a comb. */
function scatter(n: number, use: number): number {
  const value = Math.sin(n * 12.9898 + use * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/** Streaks burst out of the hull toward the exit, stretch, and are drawn after their own tips. */
export function emitFling(frame: SceneFrame, fling: Readonly<Fling>, color: Readonly<Rgb>): void {
  const since = (frame.time - fling.at) / FLING.seconds;
  if (!(since >= 0 && since < 1) || fling.power <= 0) {
    return;
  }
  const { x, y, ux, uy, power } = fling;
  const count = Math.round(FLING.streaks * (0.4 + 0.6 * power));
  for (let i = 0; i < count; i++) {
    const side = (2 * (i + 0.5)) / count - 1;
    const wait = 0.12 * scatter(i, 1);
    const age = (since - wait) / (1 - wait);
    if (age <= 0) {
      continue;
    }
    const angle = side * FLING.fan * (0.6 + 0.4 * scatter(i, 2));
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = ux * cos - uy * sin;
    const dy = ux * sin + uy * cos;
    const far =
      FLING.reach *
      power *
      (1 - (1 - FLING.outer) * Math.abs(side)) *
      (0.65 + 0.35 * scatter(i, 3));
    const head = far * (1 - (1 - age) ** 2.6);
    const tail = far * age ** 1.5 * 0.92;
    if (head - tail < 2) {
      continue;
    }
    const startX = x - uy * side * FLING.abreast;
    const startY = y + ux * side * FLING.abreast;
    const left = (1 - age) ** 0.8;
    const wide = FLING.halfWidth * (0.45 + 0.55 * scatter(i, 4)) * (0.6 + 0.4 * power);
    let [from, to] = knots;
    for (let n = 0; n <= FLING.pieces; n++) {
      const t = n / FLING.pieces;
      const out = tail + (head - tail) * t;
      to.x = startX + dx * out;
      to.y = startY + dy * out;
      to.nx = -dy;
      to.ny = dx;
      // A needle: fullest near its head, drawn out to nothing behind.
      const full = t < 0.78 ? (t / 0.78) ** 1.4 : 1 - ((t - 0.78) / 0.22) ** 2;
      to.halfWidth = wide * (0.15 + 0.85 * full);
      to.heat = 0.9 * full * left;
      to.alpha = FLING.alpha * full * left * (0.5 + 0.5 * power);
      to.r = color[0];
      to.g = color[1];
      to.b = color[2];
      if (n > 0) {
        pushRibbonSegment(frame, from, to);
      }
      [from, to] = [to, from];
    }
  }
}
