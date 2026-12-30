import type { ContourLockState, Position, Velocity } from '../shared-types';
import { GAME } from './constants/gameplay';
import { type SurfaceSample, sampleSurface } from './heightfield';
import { TERRAIN } from './terrainConfig';
import { getTerrainField } from './terrainField';

const surface: SurfaceSample = { height: 0, slopeX: 0, slopeY: 0 };

/** Where a hull stands to its rail, as the server judges a pose; unavailable distance is explicit null. */
export function contourLockGeometry(position: Position, state: ContourLockState) {
  const { height, slopeX, slopeY } = sampleSurface(
    getTerrainField(),
    position.x,
    position.y,
    surface
  );
  const gradientMagnitude = Math.hypot(slopeX, slopeY);
  return {
    height,
    gradientMagnitude,
    distance:
      gradientMagnitude > CONTOUR_LOCK.minimumGradient
        ? Math.abs(height - state.height) / gradientMagnitude
        : null,
  };
}

export const CONTOUR_LOCK = {
  captureRadius: 48,
  hopRadius: 64,
  railTolerance: 6,
  acquisitionMs: 800,
  /**
   * A press with no line in reach yet holds this many 60 Hz frames for one the ship is flying onto.
   * The pilot's client holds it; what the server hears is the ordinary lock it ends in.
   */
  pressHoldFrames: 18,
  /**
   * A ride that would hit something sooner than this, in 60 Hz frames, is none: a press takes another
   * line, or is refused. One that only runs out of line gives way to a longer one, but is never refused.
   */
  shortestRideFrames: 60,
  /** How many 60 Hz frames longer the ride behind a pilot must last for a press to turn the ship round. */
  turnBackFrames: 90,
  speedMultiplier: 1.2,
  /** What a held brake leaves of the ship's cruise on a rail: a crawl, still locked to the line. */
  crawl: 0.25,
  /** 60 Hz frames a held brake takes to bring a ride from its full speed to a standstill. */
  brakeFrames: 60,
  // A locked rail remains usable through shallow bends; ordinary terrain boost
  // thresholds describe speed bonuses, not whether a contour exists.
  minimumGradient: 1e-8,
} as const;

export function isContourLockState(value: unknown): value is ContourLockState {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).every((key) => key === 'height' || key === 'direction') &&
    'height' in value &&
    typeof value.height === 'number' &&
    Number.isFinite(value.height) &&
    Math.abs(value.height) <= 1 + TERRAIN.LANDMARK_COUNT * TERRAIN.LANDMARK_AMP &&
    Math.abs(
      value.height / TERRAIN.CONTOUR_INTERVAL - Math.round(value.height / TERRAIN.CONTOUR_INTERVAL)
    ) < 1e-9 &&
    'direction' in value &&
    (value.direction === 1 || value.direction === -1)
  );
}

export function contourLockSpeed(cruise: number): number {
  return cruise * (1 + TERRAIN.CONTOUR_SPEED_BONUS) * CONTOUR_LOCK.speedMultiplier;
}

/** Local normal distance to the selected level; flat ground cannot supply a rail. */
export function contourLockDistance(position: Position, state: ContourLockState): number {
  sampleSurface(getTerrainField(), position.x, position.y, surface);
  const magnitude = Math.hypot(surface.slopeX, surface.slopeY);
  return magnitude > CONTOUR_LOCK.minimumGradient
    ? Math.abs(surface.height - state.height) / magnitude
    : Infinity;
}

/** Local direction field along the level, easing back onto it from either side. */
function contourDirection(
  position: Position,
  state: ContourLockState,
  speed: number
): Velocity | null {
  const { height, slopeX, slopeY } = sampleSurface(
    getTerrainField(),
    position.x,
    position.y,
    surface
  );
  const magnitude = Math.hypot(slopeX, slopeY);
  if (magnitude <= CONTOUR_LOCK.minimumGradient) {
    return null;
  }
  const distance = (state.height - height) / magnitude;
  if (Math.abs(distance) > CONTOUR_LOCK.hopRadius) {
    return null;
  }
  const normal = Math.max(-speed * 0.75, Math.min(speed * 0.75, distance * 0.25));
  const tangent = Math.sqrt(speed * speed - normal * normal) * state.direction;
  return {
    x: (-slopeY * tangent + slopeX * normal) / magnitude,
    y: (slopeX * tangent + slopeY * normal) / magnitude,
  };
}

/**
 * One tick along the rail at `speed` px, wherever the speed came from: live
 * flight, a hull a tow cable holds back, and the step the server judges a pose by.
 * Integrate the bend in bounded substeps; return the actual displacement as velocity. A look far
 * down the rail takes long strides in few `steps`.
 */
export function contourRailVelocity(
  position: Position,
  state: ContourLockState,
  speed: number,
  steps = Math.min(16, Math.max(1, Math.ceil(speed)))
): Velocity | null {
  const dt = 1 / steps;
  let cursor = { ...position };
  for (let step = 0; step < steps; step++) {
    const first = contourDirection(cursor, state, speed);
    if (!first) {
      return null;
    }
    const middle = contourDirection(
      { x: cursor.x + (first.x * dt) / 2, y: cursor.y + (first.y * dt) / 2 },
      state,
      speed
    );
    if (!middle) {
      return null;
    }
    cursor = { x: cursor.x + middle.x * dt, y: cursor.y + middle.y * dt };
  }
  const dx = cursor.x - position.x;
  const dy = cursor.y - position.y;
  const length = Math.hypot(dx, dy);
  // Keep the flight speed contract while using the integrated chord's heading.
  return length > 0 ? { x: (dx * speed) / length, y: (dy * speed) / length } : { x: 0, y: 0 };
}

/** One tick along the rail at the speed `cruise` earns there: flight, bridge glides and previews. */
export function contourLockVelocity(
  position: Position,
  state: ContourLockState,
  cruise: number
): Velocity | null {
  return contourRailVelocity(position, state, contourLockSpeed(cruise));
}

/** A settled pilot may reverse on the current rail or catch one adjacent level. */
export function canHopContour(
  position: Position,
  previous: ContourLockState,
  candidate: ContourLockState
): boolean {
  return (
    ((previous.height === candidate.height && previous.direction !== candidate.direction) ||
      Math.abs(Math.abs(previous.height - candidate.height) - TERRAIN.CONTOUR_INTERVAL) < 1e-9) &&
    contourLockDistance(position, previous) <= CONTOUR_LOCK.railTolerance &&
    contourLockDistance(position, candidate) <= CONTOUR_LOCK.hopRadius
  );
}

/** The same accelerated guidance drives both live flight and a bounded hop preview. */
export function acceleratedContourVelocity(
  position: Position,
  state: ContourLockState,
  cruise: number,
  speed: number,
  acceleration: number
): Velocity | null {
  const targetSpeed = contourLockSpeed(cruise);
  const actualSpeed = Math.min(targetSpeed, speed + (acceleration * targetSpeed) / cruise);
  return contourRailVelocity(position, state, actualSpeed);
}

/** One tick along the rail with the brake held: the ride slows evenly to a crawl and stays locked. */
export function brakedContourVelocity(
  position: Position,
  state: ContourLockState,
  cruise: number,
  speed: number
): Velocity | null {
  const slower = speed - contourLockSpeed(cruise) / CONTOUR_LOCK.brakeFrames;
  return contourRailVelocity(
    position,
    state,
    Math.max(slower, Math.min(speed, cruise * CONTOUR_LOCK.crawl))
  );
}

/** Refuse a line whose intervening bend or flat patch would drop guidance mid-glide. */
export function canReachContour(
  position: Position,
  state: ContourLockState,
  cruise: number,
  speed: number,
  acceleration: number
): boolean {
  let cursor = { ...position };
  let currentSpeed = speed;
  for (let frame = 0; frame < Math.ceil((CONTOUR_LOCK.acquisitionMs * GAME.FPS) / 1000); frame++) {
    const velocity = acceleratedContourVelocity(cursor, state, cruise, currentSpeed, acceleration);
    if (!velocity) {
      return false;
    }
    cursor = { x: cursor.x + velocity.x, y: cursor.y + velocity.y };
    currentSpeed = Math.hypot(velocity.x, velocity.y);
    if (contourLockDistance(cursor, state) <= CONTOUR_LOCK.railTolerance) {
      return true;
    }
  }
  return false;
}
