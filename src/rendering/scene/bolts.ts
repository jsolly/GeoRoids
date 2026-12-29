/**
 * A live shot in the world pass: a white-hot head that tapers into a long tail of the
 * shooter's color, over a soft streak of its light on the floor. The Hauler's is the
 * longer and thicker of the two.
 */

import { LASER } from '../../../shared/constants/gameplay';
import type { ShipKitId } from '../../../shared-types';
import {
  pushBurstLight,
  pushLine,
  pushRibbonSegment,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

/** The longest a bolt reaches behind its head, world units: how far off screen one still shows. */
export const BOLT_LENGTH = 92;
/** Each kit's bolt: its length, and half width in hit radii. The core that strikes is the same. */
const BOLT = {
  scout: { length: 70, halfWidth: LASER.HIT_RADIUS * 1.6 },
  hauler: { length: BOLT_LENGTH, halfWidth: LASER.HIT_RADIUS * 2.3 },
} as const satisfies Readonly<Record<ShipKitId, { length: number; halfWidth: number }>>;
const BOLT_HEAT = 0.95;
/** A lance's color deepens by this power, so its additive light stays the pilot's hue. */
const LANCE_TINT = 1.8;
/** Segments a lance is built of, and the share of its length that rounds off its head. */
const LANCE = { segments: 9, nose: 0.16 } as const;
/** A bolt lights the hulls and rocks it passes, in the pilot's colour: how far, world units, and how brightly. */
const LIGHT = { reach: 125, intensity: 0.9 } as const;
/** The solid heart of a bolt, which also hides what it passes over. */
const CORE = {
  color: hexToRgb('#FFFBEF'),
  halfWidth: LASER.HIT_RADIUS * 0.34,
  glow: 3,
  alpha: 1,
  occlusion: 1,
} as const;
const streak = {
  color: [0, 0, 0] as Rgb,
  halfWidth: 0,
  glow: 34,
  alpha: 0.45,
  occlusion: 0,
};

let fore = ribbonKnot();
let aft = ribbonKnot();

/**
 * A blade of light with its rounded head at (x, y) and its tail trailing `length` behind it,
 * against the unit direction (dx, dy): `heat` (0..1) sets how much of its middle burns white.
 */
export function pushLance(
  frame: SceneFrame,
  x: number,
  y: number,
  dx: number,
  dy: number,
  length: number,
  halfWidth: number,
  heat: number,
  alpha: number,
  color: Readonly<Rgb>
): void {
  for (let i = 0; i <= LANCE.segments; i++) {
    // Knots crowd toward the head, where the outline turns fastest.
    const t = (i / LANCE.segments) ** 1.7;
    const left = 1 - t;
    [fore, aft] = [aft, fore];
    aft.x = x - dx * length * t;
    aft.y = y - dy * length * t;
    aft.nx = -dy;
    aft.ny = dx;
    aft.halfWidth = halfWidth * Math.sqrt(Math.min(1, t / LANCE.nose)) * left ** 0.9;
    aft.heat = heat * left ** 1.4;
    aft.r = color[0] ** LANCE_TINT;
    aft.g = color[1] ** LANCE_TINT;
    aft.b = color[2] ** LANCE_TINT;
    aft.alpha = alpha * left ** 0.7;
    if (i > 0) {
      pushRibbonSegment(frame, fore, aft);
    }
  }
}

/** Draw one of `kit`'s bolts with its head at (x, y), flying along the unit direction (dx, dy). */
export function pushBolt(
  frame: SceneFrame,
  kit: ShipKitId,
  x: number,
  y: number,
  dx: number,
  dy: number,
  energy: number,
  color: Readonly<Rgb>
): void {
  const length = BOLT[kit].length * energy;
  streak.color[0] = color[0];
  streak.color[1] = color[1];
  streak.color[2] = color[2];
  pushLine(frame, 'floor', x - dx * length * 0.6, y - dy * length * 0.6, x, y, streak);
  pushLance(frame, x, y, dx, dy, length, BOLT[kit].halfWidth, BOLT_HEAT, 1, color);
  pushBurstLight(frame, x, y, LIGHT.reach, LIGHT.intensity * energy, color);
  const back = length * 0.3;
  const front = length * 0.05;
  pushLine(frame, 'air', x - dx * back, y - dy * back, x - dx * front, y - dy * front, CORE);
}
