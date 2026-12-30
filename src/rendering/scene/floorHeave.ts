/**
 * The floor's heave: how far the ground is pushed sideways by the force on it. A short list of
 * pulses, each a stretch of ground with the way and the distance it is shoved, is added up into
 * one low-resolution field, which `movedGround.ts` turns into the one motion of the ground and of all
 * that lies on it, so no patch of terrain is ever rebuilt.
 *
 * - `emitPluck`: a hull that catches a rail strikes it like a string. The rail and the lines
 *   beside it bow the way the hull flew, swing back past straight and settle in a quarter of a
 *   second, while a dent runs off along the rail both ways.
 * - `emitPress`: a ride presses the lines on either side of its rail apart, in a bow wave that
 *   moves with the hull. The rail itself stays under it.
 * - `emitWhip`: a rail let go is drawn aside once after the hull and lies down again, and one wave
 *   runs off along it, ahead.
 * - `emitHeaveRing`: a blow's ring shoves the ground outward as it passes.
 *
 * Reduced motion pushes nothing.
 */

import { whipReach } from './floorLook';
import type { LockedRail, RailPoint } from './lockedRail';
import { pushHeave, type SceneFrame } from './sceneFrame';

/**
 * How many times smaller than the canvas the field of pushes is, and the farthest one of them
 * shoves the ground (world units).
 */
export const FLOOR_HEAVE = { divisor: 8, most: 24 } as const;

/** A rail as a struck string; lengths are world units. */
interface StringLook {
  /**
   * Seconds until it is still, how fast the swing dies, and the time of one swing there and back
   * (null: it bows once, and comes to rest without passing straight).
   */
  seconds: number;
  settle: number;
  swing: number | null;
  /** The bow takes this long to be driven in. */
  drive: number;
  /** How far the rail bows at the hull, over how much of it, and how far out the lines beside it follow. */
  bow: number;
  reach: number;
  across: number;
  /** The dent that runs off along it each way: how deep, how long, how fast, and how soon it dies. */
  dent: number;
  dentLength: number;
  dentSpeed: number;
  dentSettle: number;
  step: number;
}

/** The rail a hull catches: one hard blow, soon still. */
const CAUGHT: StringLook = {
  seconds: 0.42,
  settle: 0.1,
  swing: 0.19,
  drive: 0.012,
  bow: 23,
  reach: 210,
  across: 82,
  dent: 13,
  dentLength: 62,
  dentSpeed: 1500,
  dentSettle: 0.17,
  step: 26,
};

/** The rail a hull lets go: drawn aside once, wider, and laid back down. */
const LET_GO: StringLook = {
  ...CAUGHT,
  seconds: 0.56,
  swing: null,
  drive: 0.035,
  bow: 24,
  reach: 300,
  dent: 11,
};

/** The bow wave of a ride at full pace: two arms pressed off the rail, swept back from the nose. */
const PRESS = {
  /** How far ahead of the hull they begin and behind it they end. */
  ahead: 64,
  behind: 210,
  /** After a long ride they reach this much farther back, stand this much wider and shove this much harder. */
  grown: { behind: 220, wider: 50, harder: 0.6 },
  step: 22,
  /** How far off the rail they stand at the nose and at their end, and how wide they are. */
  from: 20,
  to: 78,
  widthFrom: 22,
  widthTo: 40,
  /** How far they shove the ground. */
  push: 11,
} as const;

/** The one wave that runs off along a rail let go, just behind its light. */
const WHIP = {
  wave: 17,
  length: 130,
  across: 52,
  step: 26,
} as const;

/** The ground sucked back in behind a passing ring: how deep, by its push, and how far behind, by its width. */
const RING_WAKE = { share: 0.7, behind: 1.5 } as const;

const point: RailPoint = { x: 0, y: 0, tx: 1, ty: 0 };

/** Shoves laid end to end along a line, so the push runs on without a seam. */
class HeaveRun {
  private x = 0;
  private y = 0;
  private pushX = 0;
  private pushY = 0;
  private joined = false;

  /** The next point begins a new line. */
  lift(): void {
    this.joined = false;
  }

  /** The ground at (`x`, `y`) is shoved by (`pushX`, `pushY`), dying out `radius` to either side. */
  to(frame: SceneFrame, x: number, y: number, radius: number, pushX: number, pushY: number): void {
    if (this.joined) {
      pushHeave(frame, this.x, this.y, x, y, radius, this.pushX, this.pushY, pushX, pushY);
    }
    this.x = x;
    this.y = y;
    this.pushX = pushX;
    this.pushY = pushY;
    this.joined = true;
  }
}
const run = new HeaveRun();

/** How far a plucked rail stands off its line `since` seconds after the blow, 1 at its first bow. */
function swingAt({ seconds, settle, swing, drive }: StringLook, since: number): number {
  if (since >= seconds) {
    return 0;
  }
  const driven = 1 - Math.exp(-since / drive);
  if (swing === null) {
    const left = 1 - since / seconds;
    return driven * left * left * (3 - 2 * left);
  }
  return driven * Math.exp(-since / settle) * Math.cos((since / swing) * Math.PI * 2);
}

/**
 * A rail struck `since` seconds ago at the point `struck` along it from the hull, bowing toward
 * `side` (+1: its left), `strength` strong.
 */
export function emitPluck(
  frame: SceneFrame,
  rail: LockedRail,
  struck: number,
  since: number,
  side: number,
  strength: number,
  look: StringLook = CAUGHT
): void {
  if (!(since >= 0 && since < look.seconds)) {
    return;
  }
  const bow = look.bow * swingAt(look, since);
  const dent = look.dent * Math.exp(-since / look.dentSettle) * (1 - since / look.seconds);
  const dentAt = look.dentSpeed * since;
  const reach = Math.max(look.reach, dentAt + look.dentLength * 2);
  for (let way = -1; way <= 1; way += 2) {
    run.lift();
    for (let s = 0; s <= reach; s += look.step) {
      if (!rail.pointAt(struck + way * s, point)) {
        break;
      }
      // A string drawn aside runs straight from its peak to where it is still at rest.
      const drawn = bow * Math.max(0, 1 - s / look.reach);
      const running = dent * Math.exp(-(((s - dentAt) / look.dentLength) ** 2));
      const push = (drawn + running) * side * strength;
      run.to(frame, point.x, point.y, look.across, -point.ty * push, point.tx * push);
    }
  }
}

/**
 * The lines beside a rail ridden `way` round it, pressed aside `strength` (0..1) strong by a ride
 * whose wave has `grown` (0..1) so far.
 */
export function emitPress(
  frame: SceneFrame,
  rail: LockedRail,
  way: number,
  strength: number,
  grown: number
): void {
  if (strength < 0.02) {
    return;
  }
  const { ahead, behind, step, from, to, widthFrom, widthTo, push } = PRESS;
  const length = ahead + behind + PRESS.grown.behind * grown;
  const wide = to + PRESS.grown.wider * grown;
  const hard = push * (1 + PRESS.grown.harder * grown);
  for (let side = -1; side <= 1; side += 2) {
    run.lift();
    for (let back = 0; back <= length; back += step) {
      if (!rail.pointAt((ahead - back) * way, point)) {
        run.lift();
        continue;
      }
      const along = back / length;
      const off = side * (from + (wide - from) * along);
      const rise = Math.min(1, back / ahead);
      const shove = side * hard * strength * rise * (1 - along) ** 0.8;
      run.to(
        frame,
        point.x - point.ty * off,
        point.y + point.tx * off,
        widthFrom + (widthTo - widthFrom) * along,
        -point.ty * shove,
        point.tx * shove
      );
    }
  }
}

/**
 * A rail let go `since` seconds ago, `age` (0..1) of its release gone: it bows once toward `side` at
 * the hull, and its wave has run as far as the light that goes with it.
 */
export function emitWhip(
  frame: SceneFrame,
  rail: LockedRail,
  way: number,
  since: number,
  age: number,
  side: number,
  strength: number
): void {
  emitPluck(frame, rail, 0, since, side, strength, LET_GO);
  const reach = whipReach(age);
  const left = WHIP.wave * (1 - age) ** 1.3 * strength * side;
  run.lift();
  for (let s = Math.max(0, reach - WHIP.length * 4); s <= reach; s += WHIP.step) {
    if (!rail.pointAt(s * way, point)) {
      run.lift();
      continue;
    }
    const push = left * Math.exp(-(((reach - s) / WHIP.length - 2) ** 2));
    run.to(frame, point.x, point.y, WHIP.across, -point.ty * push, point.tx * push);
  }
}

/** How much of a ring stands at `angle` when it opens only `toward` one way (null: all round). */
export function ringShare(angle: number, toward: number | null): number {
  if (toward === null) {
    return 1;
  }
  const facing = Math.min(1, Math.max(0, (Math.cos(angle - toward) + 0.1) / 0.8));
  return facing * facing * (3 - 2 * facing);
}

/** A blow's ring, `out` from its middle and `wide` across, shoving the ground `push` outward. */
export function emitHeaveRing(
  frame: SceneFrame,
  x: number,
  y: number,
  out: number,
  wide: number,
  push: number,
  toward: number | null
): void {
  if (push < 0.2) {
    return;
  }
  ring(frame, x, y, out, wide, push, toward);
  const behind = out - wide * RING_WAKE.behind;
  if (behind > wide) {
    ring(frame, x, y, behind, wide, -push * RING_WAKE.share, toward);
  }
}

function ring(
  frame: SceneFrame,
  x: number,
  y: number,
  out: number,
  wide: number,
  push: number,
  toward: number | null
): void {
  const count = Math.max(12, Math.ceil((Math.PI * 2 * out) / wide));
  run.lift();
  for (let i = 0; i <= count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const shove = push * ringShare(angle, toward);
    run.to(frame, x + ux * out, y + uy * out, wide, ux * shove, uy * shove);
  }
}
