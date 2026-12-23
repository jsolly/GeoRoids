/**
 * A live shot in the world pass: a white-hot head that tapers into a tail of the
 * shooter's color, over a soft streak of its light on the floor.
 */

import { LASER } from '../../../shared/constants/gameplay';
import { pushLine, pushRibbonSegment, type RibbonKnot, type SceneFrame } from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

/** The longest a bolt reaches behind its head, world units: how far off screen one still shows. */
export const BOLT_LENGTH = 46;
const BOLT = { halfWidth: LASER.HIT_RADIUS * 1.5, heat: 0.75 } as const;
/** A lance's color deepens by this power, so its additive light stays the pilot's hue. */
const LANCE_TINT = 1.8;
/** Segments a lance is built of, and the share of its length that rounds off its head. */
const LANCE = { segments: 9, nose: 0.16 } as const;
/** The solid heart of a bolt, which also hides what it passes over. */
const CORE = {
  color: hexToRgb('#FFFBEF'),
  halfWidth: LASER.HIT_RADIUS * 0.26,
  glow: 2,
  alpha: 1,
  occlusion: 1,
} as const;
const streak = {
  color: [0, 0, 0] as Rgb,
  halfWidth: 0,
  glow: 24,
  alpha: 0.3,
  occlusion: 0,
};

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 0, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}
let fore = emptyKnot();
let aft = emptyKnot();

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

/** Draw one bolt with its head at (x, y), flying along the unit direction (dx, dy). */
export function pushBolt(
  frame: SceneFrame,
  x: number,
  y: number,
  dx: number,
  dy: number,
  energy: number,
  color: Readonly<Rgb>
): void {
  const length = BOLT_LENGTH * energy;
  streak.color[0] = color[0];
  streak.color[1] = color[1];
  streak.color[2] = color[2];
  pushLine(frame, 'floor', x - dx * length * 0.6, y - dy * length * 0.6, x, y, streak);
  pushLance(frame, x, y, dx, dy, length, BOLT.halfWidth, BOLT.heat, 1, color);
  const back = length * 0.3;
  const front = length * 0.05;
  pushLine(frame, 'air', x - dx * back, y - dy * back, x - dx * front, y - dy * front, CORE);
}
