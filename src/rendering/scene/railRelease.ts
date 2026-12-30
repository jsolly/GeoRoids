/**
 * The light of a rail let go. It runs off along the rail, ahead, and jumps from there to the lines
 * beside it one after another, each of which carries it on along its own curve: nothing straight is
 * drawn on the ground. The ground's own answer, the rail's one bow, is `emitWhip` (`floorHeave.ts`).
 */

import type { Velocity } from '../../../shared-types';
import { CONTOUR_LOCK_LOOK, whipReach } from './floorLook';
import { exitSide, SwellRun } from './floorSurge';
import { LockedRail, type RailPoint } from './lockedRail';
import { emitNeedle } from './rideLight';
import { pushFloorLight, type SceneFrame } from './sceneFrame';
import type { Rgb } from './shading';

const RELEASE = {
  /** The needle at the head of the light on the rail itself: its length and half width (world units). */
  length: 300,
  halfWidth: 8,
  /**
   * The jumps, in order: how far ahead along the rail each leaves it (world units), to which line
   * (levels from the rail, on the side the hull left by; below 0 the other side), and what it carries on.
   */
  jumps: [
    { at: 150, to: 1, keeps: 1 },
    { at: 340, to: -1, keeps: 0.8 },
    { at: 520, to: 2, keeps: 0.7 },
  ],
  /** Farther off than this (world units) a line is not beside the rail at all. */
  within: 190,
  /** How far the light runs on along its new line, its needle, and how wide that is (world units). */
  reach: 620,
  carried: 340,
  carriedHalfWidth: 8.5,
  /** The pool of light where it lands on the ledges there: its reach (world units), and its strength. */
  landing: { reach: 150, intensity: 2.4 },
  /** The swell it drives along that line: its pieces, width, height (world units) and light. */
  swell: { step: 24, radius: 24, height: 13, light: 1.9 },
} as const;

const run = new SwellRun();

interface Jump {
  level: number;
  x: number;
  y: number;
  way: number;
  keeps: number;
  /** 0..1 of the release gone as it lands. */
  from: number;
}

/** One pilot's rail, let go. */
export class RailRelease {
  private readonly jumps: Jump[] = [];
  private readonly rail = new LockedRail();
  private readonly point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };

  /** The hull flying `velocity` lets go of `rail`, of `level`, ridden `way` round it. */
  begin(
    frame: SceneFrame,
    rail: LockedRail,
    level: number,
    way: number,
    velocity: Readonly<Velocity>
  ): void {
    const { point } = this;
    this.jumps.length = 0;
    const off = exitSide(rail, velocity);
    for (const { at, to, keeps } of RELEASE.jumps) {
      if (!rail.pointAt(at * way, point)) {
        break;
      }
      const { x, y, tx: alongX, ty: alongY } = point;
      const next = this.beside(
        frame,
        level,
        Math.abs(to),
        Math.sign(to) * off,
        x,
        y,
        alongX,
        alongY
      );
      if (next !== null) {
        const { tangent } = this.rail;
        this.jumps.push({
          level: next,
          x: tangent.x,
          y: tangent.y,
          way: (tangent.tx * alongX + tangent.ty * alongY) * way < 0 ? -1 : 1,
          keeps,
          from: ageAt(at),
        });
      }
    }
  }

  /** The level `steps` from `level` whose line passes (`x`, `y`) to the `side` of the way (`tx`, `ty`), located. */
  private beside(
    frame: SceneFrame,
    level: number,
    steps: number,
    side: number,
    x: number,
    y: number,
    tx: number,
    ty: number
  ): number | null {
    for (const up of [steps, -steps]) {
      if (!this.rail.locate(frame.contours, level + up, x, y)) {
        continue;
      }
      const dx = this.rail.tangent.x - x;
      const dy = this.rail.tangent.y - y;
      if (Math.hypot(dx, dy) < RELEASE.within && (tx * dy - ty * dx) * side > 0) {
        return level + up;
      }
    }
    return null;
  }

  /** Draws the light `age` (0..1) of the release gone, `strength` strong, along `rail` and beyond it. */
  emit(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    age: number,
    strength: number,
    color: Readonly<Rgb>
  ): void {
    if (!(age >= 0 && age < 1)) {
      return;
    }
    const { length, halfWidth, reach, carried, carriedHalfWidth, landing, swell } = RELEASE;
    const gone = whipReach(age);
    const left = strength * (1 - age) ** 0.7;
    const on = Math.min(length, gone);
    emitNeedle(frame, rail, way, gone, on, halfWidth, left, 1 - 0.6 * age, color);
    for (const jump of this.jumps) {
      const since = (age - jump.from) / (1 - jump.from);
      if (since <= 0 || !this.rail.locate(frame.contours, jump.level, jump.x, jump.y)) {
        continue;
      }
      const share = strength * jump.keeps * (1 - since) ** 0.8;
      const out = reach * (1 - (1 - since) ** 1.8);
      const tail = this.rail.span(Math.min(carried, out));
      emitNeedle(frame, this.rail, jump.way, out, tail, carriedHalfWidth, share, 1 - since, color);
      run.lift();
      const pieces = Math.floor(tail / swell.step);
      for (let n = pieces; n >= 0; n--) {
        const back = n * swell.step;
        if (!this.rail.pointAt((out - back) * jump.way, this.point)) {
          run.lift();
          continue;
        }
        const { x, y } = this.point;
        const lit =
          share * Math.sin(Math.PI * Math.min(1, (back + swell.step) / (tail + swell.step))) ** 0.7;
        run.to(frame, x, y, swell.radius, swell.height * lit, color, swell.light * lit);
      }
      if (this.rail.pointAt(jump.way * out * 0.8, this.point)) {
        pushFloorLight(frame, this.point.x, this.point.y, {
          color,
          reach: landing.reach,
          intensity: landing.intensity * share,
        });
      }
    }
  }
}

/** 0..1: how far gone the release is when the light on the rail has run `distance`. */
function ageAt(distance: number): number {
  const { reach, ease } = CONTOUR_LOCK_LOOK.whip;
  return 1 - (1 - distance / reach) ** (1 / ease);
}
