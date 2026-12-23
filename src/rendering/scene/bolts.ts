/**
 * A live shot in the world pass: a white-hot head that tapers into a tail of the
 * shooter's color, over a soft streak of its light on the floor.
 */

import { LASER } from '../../../shared/constants/gameplay';
import { pushLine, pushRibbonSegment, type RibbonKnot, type SceneFrame } from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

/** The longest a bolt reaches behind its head, world units: how far off screen one still shows. */
export const BOLT_LENGTH = 40;
/** The tail's color deepens by this power, so the additive light stays the pilot's hue. */
const BOLT_TINT = 1.7;
/** Cross-sections from the tip back: place along the tail (0 head, 1 end), width, heat and light. */
const BOLT_SHAPE = [
  { at: -0.16, width: 0, heat: 1, alpha: 1 },
  { at: 0, width: 1, heat: 1, alpha: 1 },
  { at: 0.22, width: 0.86, heat: 0.85, alpha: 1 },
  { at: 0.55, width: 0.5, heat: 0.25, alpha: 0.75 },
  { at: 1, width: 0, heat: 0, alpha: 0 },
] as const;
const BOLT_HALF_WIDTH = LASER.HIT_RADIUS * 1.6;
/** The solid heart of the head, which also hides what it passes over. */
const CORE = {
  color: hexToRgb('#FFFBEF'),
  halfWidth: LASER.HIT_RADIUS * 0.32,
  glow: 2.5,
  alpha: 1,
  occlusion: 1,
} as const;
/** The streak of light a bolt throws on the floor. */
const FLOOR_STREAK = { halfWidth: 0, glow: 24, alpha: 0.3, occlusion: 0 } as const;

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 0, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}
let fore = emptyKnot();
let aft = emptyKnot();
const streak = { ...FLOOR_STREAK, color: [0, 0, 0] as Rgb };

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
  for (const [i, part] of BOLT_SHAPE.entries()) {
    [fore, aft] = [aft, fore];
    aft.x = x - dx * length * part.at;
    aft.y = y - dy * length * part.at;
    aft.nx = -dy;
    aft.ny = dx;
    aft.halfWidth = BOLT_HALF_WIDTH * part.width;
    aft.heat = part.heat;
    aft.r = color[0] ** BOLT_TINT;
    aft.g = color[1] ** BOLT_TINT;
    aft.b = color[2] ** BOLT_TINT;
    aft.alpha = part.alpha;
    if (i > 0) {
      pushRibbonSegment(frame, fore, aft);
    }
  }
  pushLine(frame, 'air', x - dx * length * 0.24, y - dy * length * 0.24, x, y, CORE);
}
