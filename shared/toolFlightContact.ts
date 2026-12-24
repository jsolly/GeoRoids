import type { AsteroidData, Position, ToolTargetPose } from '../shared-types';
import { findNearestAsteroidImpact, startBesideRock } from './asteroidReflection';
import { findWorldBoundaryImpact } from './boundary';

/** Shift the shot's origin into the target's end-of-frame coordinates. */
export function relativeFlightStart(
  start: Position,
  current: Position,
  previous: Position
): Position {
  return { x: start.x + current.x - previous.x, y: start.y + current.y - previous.y };
}

function at(start: Position, end: Position, fraction: number): Position {
  return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
}

/**
 * How much of the flight from `start` to `end` is flown when it meets `asteroid`, which moved and
 * turned from `previous` to where it stands meanwhile.
 */
export function movingAsteroidContact(
  start: Position,
  end: Position,
  asteroid: Pick<
    AsteroidData,
    'id' | 'position' | 'size' | 'rotation' | 'vertices' | 'offsets' | 'phenomenon'
  >,
  previous: ToolTargetPose = asteroid.position
): number | undefined {
  const from = startBesideRock(start, asteroid, previous);
  const length = Math.hypot(end.x - from.x, end.y - from.y);
  const impact = findNearestAsteroidImpact(from, end, [asteroid]);
  return impact && length > 0 ? impact.distance / length : undefined;
}

/** Choose the first contact; the world wall wins a tie with a hull. */
export function firstToolFlightContact<T>(
  start: Position,
  end: Position,
  bodies: readonly T[],
  contactFraction: (body: T) => number | undefined
):
  | { kind: 'body'; body: T; fraction: number; point: Position }
  | { kind: 'boundary'; point: Position }
  | undefined {
  let hit: { body: T; fraction: number } | undefined;
  for (const body of bodies) {
    const fraction = contactFraction(body);
    if (fraction !== undefined && (!hit || fraction < hit.fraction)) {
      hit = { body, fraction };
    }
  }
  const boundary = findWorldBoundaryImpact(start, end);
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (boundary && (!hit || boundary.distance <= hit.fraction * length)) {
    return { kind: 'boundary', point: boundary.point };
  }
  return hit ? { kind: 'body', ...hit, point: at(start, end, hit.fraction) } : undefined;
}
