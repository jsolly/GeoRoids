import type { AsteroidData, Position, ToolTargetPose } from '../shared-types';

type ReflectionAsteroid = Pick<
  AsteroidData,
  'id' | 'position' | 'size' | 'rotation' | 'vertices' | 'offsets' | 'phenomenon'
>;

/** Invalid/excessive geometry fails before tracing; never omit a nearer obstacle. */
export const REFLECTION_LIMITS = {
  coordinate: 10_000_000,
  distance: 1_000_000,
  vertices: 64,
  asteroids: 512,
  bounces: 32,
} as const;

const EPSILON = 1e-7;
const CORNER_PROBE = EPSILON * 32;

interface AsteroidImpact {
  asteroidId: string;
  point: Position;
  /** Unit outward normal; an exact vertex uses the adjacent-face bisector. */
  normal: Position;
  distance: number;
}

export interface ReflectionPreview {
  segments: Array<{ start: Position; end: Position; asteroidId?: string }>;
  impacts: AsteroidImpact[];
  finalDirection: Position;
  traveledDistance: number;
  termination: 'distance' | 'bounce-limit' | 'blocked' | 'stationary';
}

interface ReflectionPreviewOptions {
  maxDistance: number;
  /** Maximum reflections, not hits: the following hit ends the preview. */
  maxBounces: number;
  /** Include all physical obstacles; return false for an absorbing surface. */
  canReflect?: (asteroid: ReflectionAsteroid) => boolean;
}

/** A rock on its own drift, standing where the tick being flown leaves it. */
export type DriftingAsteroid = ReflectionAsteroid &
  Pick<AsteroidData, 'velocity' | 'angularVelocity'>;

interface PreparedAsteroid {
  asteroid: ReflectionAsteroid;
  points: Position[];
  x: number;
  y: number;
  size: number;
  rotation: number;
  vertices: number;
  offsets: number[];
  mirror: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

// Live server rocks are reused across shots. A pose or contour change replaces
// this entry; removed rocks and their private geometry can be collected.
const preparedContours = new WeakMap<ReflectionAsteroid, PreparedAsteroid>();

function sameContour(asteroid: ReflectionAsteroid, cached: PreparedAsteroid): boolean {
  if (
    !Object.is(asteroid.position.x, cached.x) ||
    !Object.is(asteroid.position.y, cached.y) ||
    !Object.is(asteroid.size, cached.size) ||
    !Object.is(asteroid.rotation, cached.rotation) ||
    asteroid.vertices !== cached.vertices ||
    asteroid.offsets.length !== cached.offsets.length ||
    isMirrorRock(asteroid) !== cached.mirror
  ) {
    return false;
  }
  for (let index = 0; index < asteroid.offsets.length; index++) {
    if (!Object.is(asteroid.offsets[index], cached.offsets[index])) {
      return false;
    }
  }
  return true;
}

function prepareContour(asteroid: ReflectionAsteroid): PreparedAsteroid {
  const cached = preparedContours.get(asteroid);
  if (cached && sameContour(asteroid, cached)) {
    return cached;
  }
  // Validate all geometry, even an obstacle outside the swept segment's bounds.
  const points = asteroidPolygonPoints(asteroid);
  const prepared: PreparedAsteroid = {
    asteroid,
    points,
    x: asteroid.position.x,
    y: asteroid.position.y,
    size: asteroid.size,
    rotation: asteroid.rotation,
    vertices: asteroid.vertices,
    offsets: [...asteroid.offsets],
    mirror: isMirrorRock(asteroid),
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  };
  for (const point of points) {
    prepared.minX = Math.min(prepared.minX, point.x);
    prepared.maxX = Math.max(prepared.maxX, point.x);
    prepared.minY = Math.min(prepared.minY, point.y);
    prepared.maxY = Math.max(prepared.maxY, point.y);
  }
  preparedContours.set(asteroid, prepared);
  return prepared;
}

function assertPoint(point: Position): void {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    Math.abs(point.x) > REFLECTION_LIMITS.coordinate ||
    Math.abs(point.y) > REFLECTION_LIMITS.coordinate
  ) {
    throw new RangeError('Reflection coordinates must be finite and within world limits');
  }
}

function assertDistance(distance: number): void {
  if (!Number.isFinite(distance) || distance < 0 || distance > REFLECTION_LIMITS.distance) {
    throw new RangeError('Reflection distance exceeds the finite tracing limit');
  }
}

function cross(a: Position, b: Position): number {
  return a.x * b.y - a.y * b.x;
}

function subtract(a: Position, b: Position): Position {
  return { x: a.x - b.x, y: a.y - b.y };
}

function advance(start: Position, direction: Position, distance: number): Position {
  return { x: start.x + direction.x * distance, y: start.y + direction.y * distance };
}

/** Sides standing in for a hit circle: they stray less than 1% inside it. */
const CIRCLE_SIDES = 24;

/** A mirror rock's flat faces throw bolts back, so its hit shape is the polygon it is drawn as. */
export function isMirrorRock(asteroid: Pick<AsteroidData, 'phenomenon'>): boolean {
  return asteroid.phenomenon?.kind === 'reflective';
}

/**
 * The outline bolts, tools and crawlers meet: the hit circle every other
 * collision uses, or a mirror rock's own polygon.
 */
export function asteroidPolygonPoints(asteroid: ReflectionAsteroid): Position[] {
  assertPoint(asteroid.position);
  if (
    !Number.isFinite(asteroid.size) ||
    asteroid.size <= 0 ||
    asteroid.size > REFLECTION_LIMITS.distance ||
    !Number.isFinite(asteroid.rotation) ||
    !Number.isInteger(asteroid.vertices) ||
    asteroid.vertices < 3 ||
    asteroid.vertices > REFLECTION_LIMITS.vertices ||
    asteroid.offsets.length > REFLECTION_LIMITS.vertices
  ) {
    throw new RangeError('Invalid reflection asteroid contour');
  }
  const points: Position[] = [];
  const mirror = isMirrorRock(asteroid);
  const sides = mirror ? asteroid.vertices : CIRCLE_SIDES;
  for (let index = 0; index < sides; index += 1) {
    const offset = mirror ? (asteroid.offsets[index] ?? 1) : 1;
    if (!Number.isFinite(offset) || offset < 0 || offset > 4) {
      throw new RangeError('Invalid reflection asteroid radial offset');
    }
    const angle = asteroid.rotation + (index * Math.PI * 2) / sides;
    const point = {
      x: asteroid.position.x + asteroid.size * offset * Math.cos(angle),
      y: asteroid.position.y + asteroid.size * offset * Math.sin(angle),
    };
    assertPoint(point);
    points.push(point);
  }
  // Radial vertices have counterclockwise winding. A zero-area contour cannot
  // define a reflecting interior; reject it instead of manufacturing a normal.
  let twiceArea = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (a && b) {
      twiceArea += cross(subtract(a, asteroid.position), subtract(b, asteroid.position));
    }
  }
  if (twiceArea <= EPSILON * EPSILON) {
    throw new RangeError('Reflection asteroid has no polygon interior');
  }
  return points;
}

function prepare(asteroids: readonly ReflectionAsteroid[]): PreparedAsteroid[] {
  if (asteroids.length > REFLECTION_LIMITS.asteroids) {
    throw new RangeError('Reflection obstacle count exceeds the tracing limit');
  }
  const ids = new Set<string>();
  return asteroids.map((asteroid) => {
    if (!asteroid.id || ids.has(asteroid.id)) {
      throw new RangeError('Reflection obstacles require unique nonempty IDs');
    }
    ids.add(asteroid.id);
    return prepareContour(asteroid);
  });
}

/** -1 outside, 0 on the boundary, 1 inside (including concave radial contours). */
function containment(point: Position, polygon: readonly Position[]): -1 | 0 | 1 {
  let inside = false;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    if (!a || !b) {
      continue;
    }
    const edge = subtract(b, a);
    const relative = subtract(point, a);
    const length = Math.hypot(edge.x, edge.y);
    if (length <= EPSILON) {
      continue;
    }
    const along = (relative.x * edge.x + relative.y * edge.y) / length;
    if (
      Math.abs(cross(edge, relative)) / length <= EPSILON &&
      along >= -EPSILON &&
      along <= length + EPSILON
    ) {
      return 0;
    }
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside ? 1 : -1;
}

/** The outward normal of the face of `polygon` nearest `point`, which lies inside it. */
function nearestFaceNormal(point: Position, polygon: readonly Position[]): Position {
  let normal = { x: 1, y: 0 };
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    if (!a || !b) {
      continue;
    }
    const edge = subtract(b, a);
    const length = Math.hypot(edge.x, edge.y);
    if (length <= EPSILON) {
      continue;
    }
    const relative = subtract(point, a);
    const along = Math.max(
      0,
      Math.min(1, (relative.x * edge.x + relative.y * edge.y) / (length * length))
    );
    const distance = Math.hypot(relative.x - edge.x * along, relative.y - edge.y * along);
    if (distance < nearest) {
      nearest = distance;
      normal = { x: edge.y / length, y: -edge.x / length };
    }
  }
  return normal;
}

/** What a point that starts inside a rock's outline meets: the rock, where it stands. */
function impactFromInside(
  start: Position,
  direction: Position,
  { asteroid, points, mirror }: PreparedAsteroid
): AsteroidImpact | null {
  const normal = nearestFaceNormal(start, points);
  // A mirror throws back only what flies at its face.
  return mirror && direction.x * normal.x + direction.y * normal.y >= 0
    ? null
    : { asteroidId: asteroid.id, point: { ...start }, normal, distance: 0 };
}

/**
 * The first face a flight enters `prepared` through. Leaving a face is never an impact, and a
 * flight that starts inside has struck the rock already, unless it is on its way off that rock.
 */
function polygonImpact(
  start: Position,
  direction: Position,
  maxDistance: number,
  prepared: PreparedAsteroid,
  ignoreOriginAsteroidId?: string
): AsteroidImpact | null {
  const { asteroid, points } = prepared;
  const leaving = asteroid.id === ignoreOriginAsteroidId;
  if (containment(start, points) === 1) {
    return leaving ? null : impactFromInside(start, direction, prepared);
  }
  let closest: AsteroidImpact | null = null;
  const normalSum = { x: 0, y: 0 };
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (!a || !b) {
      continue;
    }
    const edge = subtract(b, a);
    const length = Math.hypot(edge.x, edge.y);
    const denominator = cross(direction, edge);
    // A flight enters across a face whose outward normal it flies against, never along one.
    if (length <= EPSILON || denominator >= -Number.EPSILON * 16 * length) {
      continue;
    }
    const relative = subtract(a, start);
    const distance = cross(relative, edge) / denominator;
    const along = cross(relative, direction) / denominator;
    if (
      distance < -EPSILON ||
      distance > maxDistance + EPSILON ||
      along < -EPSILON / length ||
      along > 1 + EPSILON / length ||
      (leaving && distance <= EPSILON)
    ) {
      continue;
    }
    const clampedDistance = Math.max(0, Math.min(maxDistance, distance));
    const point = advance(start, direction, clampedDistance);
    if (along * length <= EPSILON || (1 - along) * length <= EPSILON) {
      const before = containment(advance(point, direction, -CORNER_PROBE), points);
      const after = containment(advance(point, direction, CORNER_PROBE), points);
      if (before === after || before === 0 || after === 0) {
        continue; // A vertex touch/edge graze without entering or exiting.
      }
    }
    const normal = { x: edge.y / length, y: -edge.x / length };
    if (!closest || clampedDistance < closest.distance - EPSILON) {
      closest = { asteroidId: asteroid.id, point, normal, distance: clampedDistance };
      normalSum.x = normal.x;
      normalSum.y = normal.y;
    } else if (Math.abs(clampedDistance - closest.distance) <= EPSILON) {
      normalSum.x += normal.x;
      normalSum.y += normal.y;
    }
  }
  if (closest) {
    const length = Math.hypot(normalSum.x, normalSum.y);
    if (length > EPSILON) {
      closest.normal = { x: normalSum.x / length, y: normalSum.y / length };
    }
  }
  return closest;
}

function nearestImpact(
  start: Position,
  direction: Position,
  distance: number,
  asteroids: readonly PreparedAsteroid[],
  ignoreOriginAsteroidId?: string
): AsteroidImpact | null {
  let nearest: AsteroidImpact | null = null;
  const end = advance(start, direction, distance);
  // Keep the narrow phase's edge/corner tolerances, plus rounding at the largest
  // allowed coordinates. Only disjoint swept boxes skip polygon edge work.
  const padding =
    CORNER_PROBE +
    Number.EPSILON *
      16 *
      Math.max(1, Math.abs(start.x), Math.abs(start.y), Math.abs(end.x), Math.abs(end.y));
  const minX = Math.min(start.x, end.x) - padding;
  const maxX = Math.max(start.x, end.x) + padding;
  const minY = Math.min(start.y, end.y) - padding;
  const maxY = Math.max(start.y, end.y) + padding;
  for (const asteroid of asteroids) {
    if (
      asteroid.maxX < minX ||
      asteroid.minX > maxX ||
      asteroid.maxY < minY ||
      asteroid.minY > maxY
    ) {
      continue;
    }
    const hit = polygonImpact(start, direction, distance, asteroid, ignoreOriginAsteroidId);
    if (
      hit &&
      (!nearest ||
        hit.distance < nearest.distance - EPSILON ||
        (Math.abs(hit.distance - nearest.distance) <= EPSILON &&
          hit.asteroidId < nearest.asteroidId))
    ) {
      nearest = hit;
    }
  }
  return nearest;
}

/** The first rock a point flying from `start` to `end` meets, each standing still. */
export function findNearestAsteroidImpact(
  start: Position,
  end: Position,
  asteroids: readonly ReflectionAsteroid[],
  ignoreOriginAsteroidId?: string
): AsteroidImpact | null {
  assertPoint(start);
  assertPoint(end);
  const delta = subtract(end, start);
  const distance = Math.hypot(delta.x, delta.y);
  assertDistance(distance);
  const prepared = prepare(asteroids);
  if (distance <= EPSILON) {
    return null;
  }
  return nearestImpact(
    start,
    { x: delta.x / distance, y: delta.y / distance },
    distance,
    prepared,
    ignoreOriginAsteroidId
  );
}

/**
 * `start` in the frame of a rock that moved and turned from `previous` to where it stands while
 * the point flew: from there to the flight's end, the point passes the rock as if it stood still.
 * One flight ends in the frame the next starts in, so no drift ever carries a face past a point
 * between two of them unseen.
 */
export function startBesideRock(
  start: Position,
  rock: Pick<AsteroidData, 'position' | 'rotation'>,
  previous: ToolTargetPose
): Position {
  const turned = rock.rotation - (previous.rotation ?? rock.rotation);
  const cos = Math.cos(turned);
  const sin = Math.sin(turned);
  const x = start.x - previous.x;
  const y = start.y - previous.y;
  return {
    x: rock.position.x + x * cos - y * sin,
    y: rock.position.y + x * sin + y * cos,
  };
}

interface DriftingAsteroidImpact<Rock> {
  rock: Rock;
  /** Where on the rock it struck, on the rock as it stands at the flight's end. */
  point: Position;
  normal: Position;
  /** How much of the flight was flown by then, 0 to 1. */
  share: number;
}

/**
 * The first of `rocks` a point meets on its way from `start` to `end`, `ticks` ticks of flight
 * that end with every rock where it stands now: each drifted and spun there meanwhile, so one that
 * drifts at the point is met as surely as one the point flies at.
 */
export function findDriftingAsteroidImpact<Rock extends DriftingAsteroid>(
  start: Position,
  end: Position,
  rocks: readonly Rock[],
  ticks: number,
  ignoreOriginAsteroidId?: string
): DriftingAsteroidImpact<Rock> | null {
  let nearest: DriftingAsteroidImpact<Rock> | null = null;
  for (const rock of rocks) {
    const from = startBesideRock(start, rock, {
      x: rock.position.x - rock.velocity.x * ticks,
      y: rock.position.y - rock.velocity.y * ticks,
      rotation: rock.rotation - rock.angularVelocity * ticks,
    });
    const impact = findNearestAsteroidImpact(from, end, [rock], ignoreOriginAsteroidId);
    if (!impact) {
      continue;
    }
    const share = impact.distance / Math.hypot(end.x - from.x, end.y - from.y);
    if (
      !nearest ||
      share < nearest.share ||
      (share === nearest.share && rock.id < nearest.rock.id)
    ) {
      nearest = { rock, point: impact.point, normal: impact.normal, share };
    }
  }
  return nearest;
}

/**
 * `velocity` thrown back by a face moving at `face`: turned as the face itself sees it, at the
 * speed it had. A mirror drifting at a grazing bolt so throws it clear instead of running it down.
 */
export function reflectOffMoving(
  velocity: Position,
  outwardNormal: Position,
  face: Position
): Position {
  const seen = reflectVector(subtract(velocity, face), outwardNormal);
  const out = { x: seen.x + face.x, y: seen.y + face.y };
  const speed = Math.hypot(out.x, out.y);
  const keep = speed > EPSILON ? Math.hypot(velocity.x, velocity.y) / speed : 1;
  return { x: out.x * keep, y: out.y * keep };
}

/** Pure specular reflection retains vector magnitude; energy upgrades belong to gameplay. */
export function reflectVector(vector: Position, outwardNormal: Position): Position {
  assertPoint(vector);
  assertPoint(outwardNormal);
  const length = Math.hypot(outwardNormal.x, outwardNormal.y);
  if (length <= EPSILON) {
    throw new RangeError('A reflection requires a nonzero surface normal');
  }
  const nx = outwardNormal.x / length;
  const ny = outwardNormal.y / length;
  const projection = vector.x * nx + vector.y * ny;
  return { x: vector.x - 2 * projection * nx, y: vector.y - 2 * projection * ny };
}

/** Bounded frozen-world sight geometry, suitable for the same server collision step.
 * No energy/damage policy is inferred. Distances include every leg with no epsilon
 * teleport: only the immediately previous polygon's zero-distance recontact is ignored.
 */
export function previewAsteroidReflections(
  start: Position,
  direction: Position,
  asteroids: readonly ReflectionAsteroid[],
  options: ReflectionPreviewOptions
): ReflectionPreview {
  assertPoint(start);
  assertPoint(direction);
  assertDistance(options.maxDistance);
  if (
    !Number.isInteger(options.maxBounces) ||
    options.maxBounces < 0 ||
    options.maxBounces > REFLECTION_LIMITS.bounces
  ) {
    throw new RangeError('Reflection bounce count exceeds the tracing limit');
  }
  const prepared = prepare(asteroids);
  const length = Math.hypot(direction.x, direction.y);
  const result: ReflectionPreview = {
    segments: [],
    impacts: [],
    finalDirection:
      length > EPSILON ? { x: direction.x / length, y: direction.y / length } : { x: 0, y: 0 },
    traveledDistance: 0,
    termination: length <= EPSILON ? 'stationary' : 'distance',
  };
  if (length <= EPSILON) {
    return result;
  }
  let origin = { ...start };
  let previousId: string | undefined;
  let bounces = 0;
  while (result.traveledDistance < options.maxDistance) {
    const remaining = options.maxDistance - result.traveledDistance;
    const hit = nearestImpact(origin, result.finalDirection, remaining, prepared, previousId);
    const end = hit?.point ?? advance(origin, result.finalDirection, remaining);
    assertPoint(end);
    result.segments.push({ start: origin, end, ...(hit ? { asteroidId: hit.asteroidId } : {}) });
    result.traveledDistance += hit?.distance ?? remaining;
    if (!hit) {
      break;
    }
    result.impacts.push(hit);
    const obstacle = prepared.find((entry) => entry.asteroid.id === hit.asteroidId);
    if (
      obstacle !== undefined &&
      options.canReflect &&
      options.canReflect(obstacle.asteroid) !== true
    ) {
      result.termination = 'blocked';
      break;
    }
    if (bounces >= options.maxBounces) {
      result.termination = 'bounce-limit';
      break;
    }
    result.finalDirection = reflectVector(result.finalDirection, hit.normal);
    origin = end;
    previousId = hit.asteroidId;
    bounces += 1;
  }
  return result;
}
