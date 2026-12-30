import { GAME } from '../../../shared/constants/gameplay';
import {
  CONTOUR_LOCK,
  canHopContour,
  contourLockDistance,
  contourRailVelocity,
} from '../../../shared/contourLock';
import { sampleGradient } from '../../../shared/heightfield';
import { getTerrainField } from '../../../shared/terrainField';
import type { ContourLockState, Position } from '../../../shared-types';
import { canvasManager } from '../../rendering/canvasSurface';
import { createContourQuery } from '../../rendering/contourSpatialIndex';
import { isRideable } from './contours';
import { getTerrainContours } from './terrainSession';

const captureCandidates = createContourQuery();

/** How a press chooses between rides it could take (distances in world units). */
const CLEARER_WAY = {
  /** Lines this much farther off than the nearest are as good to catch: half a Hauler's hull. */
  nearlyAsNear: 24,
  /** Frames longer another line must last to be taken over the one the pilot would otherwise get. */
  worthIt: 0.25 * GAME.FPS,
} as const;

/**
 * Capture only a visible nearby line, never an arbitrary implicit level in empty space: the nearest,
 * the way the nose points along it. Where the nose does not say which way (`SQUARE_ON`), or another
 * line is nearly as near, the ride with the longer clear `run` (in frames) is taken instead. A nose
 * that does say is never turned round. Where all of those would end as they begin
 * (`CONTOUR_LOCK.shortestRideFrames`), every other line in reach counts too. `patchAt` is where the
 * ship is when `position` is only where it will be: the drawn terrain is looked up there, so asking
 * ahead never loads a patch.
 */
export function findContourCapture(
  position: Position,
  angle: number,
  captureRadius: number = CONTOUR_LOCK.captureRadius,
  run: (rail: ContourLockState) => number = () => Number.POSITIVE_INFINITY,
  patchAt: Position = position
): ContourLockState | null {
  const viewport = canvasManager.getViewportSize();
  const scale = Math.max(canvasManager.getPlayfieldScale(), Number.EPSILON);
  const viewRadius = Math.hypot(viewport.width / 2, viewport.height / 2) / scale + 32 / scale;
  const levels = getTerrainContours(patchAt, viewRadius);
  const lines: { height: number; distance: number }[] = [];
  const view = {
    ...position,
    width: captureRadius * 2,
    height: captureRadius * 2,
    scale: 1,
    pad: 0,
  };
  for (let ordinal = 0; ordinal < levels.length; ordinal++) {
    const level = levels[ordinal];
    if (!level) {
      continue;
    }
    let nearest = Number.POSITIVE_INFINITY;
    for (const segment of captureCandidates(levels, ordinal, view)) {
      if (!isRideable(level, segment)) {
        continue;
      }
      const dx = segment.bx - segment.ax;
      const dy = segment.by - segment.ay;
      const length = dx * dx + dy * dy;
      const t =
        length > 0
          ? Math.max(
              0,
              Math.min(
                1,
                ((position.x - segment.ax) * dx + (position.y - segment.ay) * dy) / length
              )
            )
          : 0;
      nearest = Math.min(
        nearest,
        Math.hypot(position.x - segment.ax - t * dx, position.y - segment.ay - t * dy)
      );
    }
    // The server judges the reach by the slope, which can put a line on near-level ground farther off.
    if (
      nearest <= captureRadius &&
      contourLockDistance(position, { height: level.height, direction: 1 }) <= captureRadius
    ) {
      lines.push({ height: level.height, distance: nearest });
    }
  }
  lines.sort((a, b) => a.distance - b.distance);
  const reach = (lines[0]?.distance ?? 0) + CLEARER_WAY.nearlyAsNear;
  const ways = lines.flatMap(({ height, distance }) =>
    waysToRide(position, angle, height).map((rail, way) => ({
      rail,
      near: distance <= reach,
      worth: way === 0 ? CLEARER_WAY.worthIt : CONTOUR_LOCK.turnBackFrames,
    }))
  );
  if (ways.length <= 1) {
    return ways[0]?.rail ?? null;
  }
  const runs = new Map<ContourLockState, number>();
  const lasts = (rail: ContourLockState): number => {
    const known = runs.get(rail) ?? run(rail);
    runs.set(rail, known);
    return known < CONTOUR_LOCK.shortestRideFrames ? 0 : known;
  };
  const nearby = clearestRide(
    ways.filter(({ near }) => near),
    lasts
  );
  return nearby && lasts(nearby) === 0 ? clearestRide(ways, lasts) : nearby;
}

/** A ride a press could take, and the frames longer it must last to be worth taking over the first. */
interface WayToRide {
  readonly rail: ContourLockState;
  readonly worth: number;
}

/** The first of `ways`, unless another lasts longer than it by more than that is worth. */
function clearestRide(
  ways: readonly WayToRide[],
  lasts: (rail: ContourLockState) => number
): ContourLockState | null {
  const [first, ...others] = ways;
  if (!first) {
    return null;
  }
  let best = first.rail;
  let longest = lasts(best);
  for (const { rail, worth } of others) {
    if (longest === Number.POSITIVE_INFINITY) {
      break;
    }
    if (lasts(rail) - worth > longest) {
      best = rail;
      longest = lasts(rail) - worth;
    }
  }
  return best;
}

/**
 * A nose within 53 degrees of the line says which way along it to ride (this is that angle's cosine),
 * and the pilot's word is final. One nearer square to it does not.
 */
const SQUARE_ON = 0.6;
/** Steps, and world units each, a ride is flown ahead to see which way it leads. */
const LOOK_AHEAD = { steps: 10, stride: 12 } as const;

/**
 * The ways a press may ride the contour, the one that best keeps the pilot's heading first: that one
 * alone where the nose points along the line here, or both, by where each leads, where it does not.
 */
function waysToRide(position: Position, angle: number, height: number): ContourLockState[] {
  const gradient = sampleGradient(getTerrainField(), position.x, position.y);
  const noseX = Math.cos(angle);
  const noseY = -Math.sin(angle);
  const along =
    (-gradient.y * noseX + gradient.x * noseY) / (Math.hypot(gradient.x, gradient.y) || 1);
  if (Math.abs(along) > SQUARE_ON) {
    return [{ height, direction: along >= 0 ? 1 : -1 }];
  }
  const carried = (direction: 1 | -1): number => {
    let at = position;
    for (let step = 0; step < LOOK_AHEAD.steps; step++) {
      const flown = contourRailVelocity(at, { height, direction }, LOOK_AHEAD.stride);
      if (!flown) {
        break;
      }
      at = { x: at.x + flown.x, y: at.y + flown.y };
    }
    return (at.x - position.x) * noseX + (at.y - position.y) * noseY;
  };
  const onward = carried(1) >= carried(-1) ? 1 : -1;
  return [
    { height, direction: onward },
    { height, direction: onward === 1 ? -1 : 1 },
  ];
}

/** Reverse with a backward tangent flick; otherwise catch the first adjacent contour in reach. */
export function findContourHop(
  position: Position,
  previous: ContourLockState,
  flick: Position
): ContourLockState | null {
  const magnitude = Math.hypot(flick.x, flick.y);
  if (!Number.isFinite(magnitude) || magnitude === 0) {
    return null;
  }
  const rx = flick.x / magnitude;
  const ry = flick.y / magnitude;
  const gradient = sampleGradient(getTerrainField(), position.x, position.y);
  const gradientLength = Math.hypot(gradient.x, gradient.y);
  const along = (-gradient.y * rx + gradient.x * ry) / gradientLength;
  if (along * previous.direction < -Math.SQRT1_2) {
    const reverse: ContourLockState = { ...previous, direction: previous.direction === 1 ? -1 : 1 };
    return canHopContour(position, previous, reverse) ? reverse : null;
  }
  const levels = getTerrainContours(position, CONTOUR_LOCK.hopRadius);
  const view = {
    ...position,
    width: CONTOUR_LOCK.hopRadius * 2,
    height: CONTOUR_LOCK.hopRadius * 2,
    scale: 1,
    pad: 0,
  };
  let nearest: number = CONTOUR_LOCK.hopRadius;
  let target: ContourLockState | null = null;
  for (let ordinal = 0; ordinal < levels.length; ordinal++) {
    const level = levels[ordinal];
    if (!level) {
      continue;
    }
    if (level.height === previous.height) {
      continue;
    }
    const candidate = { height: level.height, direction: previous.direction };
    if (!canHopContour(position, previous, candidate)) {
      continue;
    }
    for (const segment of captureCandidates(levels, ordinal, view)) {
      if (!isRideable(level, segment)) {
        continue;
      }
      const sx = segment.bx - segment.ax;
      const sy = segment.by - segment.ay;
      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) < 1e-9) {
        continue;
      }
      const dx = segment.ax - position.x;
      const dy = segment.ay - position.y;
      const distance = (dx * sy - dy * sx) / cross;
      const fraction = (dx * ry - dy * rx) / cross;
      if (distance > 0 && distance <= nearest && fraction >= 0 && fraction <= 1) {
        const landing = sampleGradient(
          getTerrainField(),
          position.x + rx * distance,
          position.y + ry * distance
        );
        const projection = (-landing.y * rx + landing.x * ry) / Math.hypot(landing.x, landing.y);
        // Nearly perpendicular flicks retain travel; a deliberate diagonal chooses its heading.
        candidate.direction =
          Math.abs(projection) <= 0.15 ? previous.direction : projection > 0 ? 1 : -1;
        nearest = distance;
        target = { ...candidate };
      }
    }
  }
  return target;
}
