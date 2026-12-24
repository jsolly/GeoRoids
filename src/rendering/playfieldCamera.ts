import { ROID } from '../../shared/constants/gameplay';
import { WORLD } from '../../shared/world';
import type { Position } from '../../shared-types';

export type PlayfieldSize = { width: number; height: number };

/** Single close/play scale used by the renderer; the minimap is the wide view. */
export const PLAYFIELD_CLOSE_SCALE = 1;

/**
 * How far from the ship, on either axis, a view may reach. The server sends a scanning pilot the
 * rocks whose centers lie in the `WORLD.interestRadius` square, so a view stops the largest rock's
 * radius short of it, and no rock half inside the view can be missing.
 */
export const VIEW_REACH = WORLD.interestRadius - ROID.COLOSSAL_SIZE;

/** The furthest a ship-centered view of `width` by `height` CSS pixels may zoom out. */
export function widestViewZoom(width: number, height: number): number {
  return Math.max(width, height) / 2 / (VIEW_REACH * PLAYFIELD_CLOSE_SCALE);
}

/** Short side of the screen, in CSS pixels, that flight shows at one CSS pixel per world unit. */
const FLIGHT_SHORT_SIDE = 640;
const CLOSEST_FLIGHT_ZOOM = 1.55;

/**
 * The zoom of plain flight. A larger screen draws the same stretch of the world bigger instead of
 * showing more of it, so your ship keeps its share of the picture and every desktop pilot sees
 * about as far ahead. Phones and small windows stay at 1.
 */
export function flightZoom(width: number, height: number): number {
  return Math.max(1, Math.min(CLOSEST_FLIGHT_ZOOM, Math.min(width, height) / FLIGHT_SHORT_SIDE));
}

/** Mineral Scan widens the view to the whole scanned disc plus this margin, where it can. */
const SCAN_VIEW_MARGIN = 1.15;

/**
 * The zoom a running scan of `reach` world units pulls out to, so the whole scanned disc shows.
 * The long side of the screen stops at the rocks the server sends (`widestViewZoom`), so on a
 * screen longer than `VIEW_REACH` over the scan's reach (about 2.2:1 for the stock scan, 1.6:1 for
 * a Deep Array) the ends of the disc across the short side run off screen. They are scanned and
 * charted all the same.
 */
export function scanViewZoom(reach: number, width: number, height: number): number {
  const wholeDisc =
    Math.min(width, height) / 2 / (reach * SCAN_VIEW_MARGIN * PLAYFIELD_CLOSE_SCALE);
  return Math.min(1, Math.max(widestViewZoom(width, height), wholeDisc));
}

/** Ship-centered projection. Scale 1 matches today's 1:1 camera. */
export function projectWorldToScreenInto(
  out: { x: number; y: number },
  world: Position,
  ship: Position,
  canvas: PlayfieldSize,
  scale = 1
): { x: number; y: number } {
  out.x = world.x - ship.x;
  out.y = world.y - ship.y;
  out.x = canvas.width / 2 + out.x * scale;
  out.y = canvas.height / 2 + out.y * scale;
  return out;
}

const EMPTY_OFFSETS = [1];

/** Keep an asteroid's stroke visible when its snapshot has no radial offsets. */
export function drawingOffsets(offsets: readonly number[]): readonly number[] {
  return offsets.length > 0 ? offsets : EMPTY_OFFSETS;
}
